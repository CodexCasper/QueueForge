const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const bcrypt = require("bcrypt");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

process.env.JWT_ACCESS_SECRET = "phase7-obs-access-secret";
process.env.JWT_REFRESH_SECRET = "phase7-obs-refresh-secret";
process.env.JWT_ACCESS_EXPIRES_IN = "15m";
process.env.JWT_REFRESH_EXPIRES_IN = "7d";
process.env.CORS_ORIGIN = "http://localhost:5173";
process.env.AUTH_RATE_LIMIT_MAX = "1000";
process.env.API_RATE_LIMIT_MAX = "100000";
process.env.WORKER_STALE_THRESHOLD_MS = "15000";

const prisma = require("../src/config/prisma");
const jobsRepository = require("../src/modules/jobs/jobs.repository");
const { startWorker } = require("../src/worker/worker");
const { generateAccessToken } = require("../src/config/jwt");
const telemetry = require("../src/utils/telemetry");

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createdJobIds = [];
const createdWorkerIds = [];
const createdUserIds = [];

const loadApp = () => {
    delete require.cache[require.resolve("../src/app")];
    return require("../src/app");
};

let server;
let baseUrl;

async function waitUntil(predicate, timeoutMs = 10000, intervalMs = 25) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (await predicate()) {
            return;
        }
        await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error(`Condition not met within ${timeoutMs}ms`);
}

async function createTokenForRole(role, suffix) {
    const user = await prisma.user.create({
        data: {
            name: `Phase7 ${role} ${suffix}`,
            email: `phase7-${role.toLowerCase()}-${runId}-${suffix}@example.test`,
            password: await bcrypt.hash("Phase7Pass!1", 10),
            role,
        },
    });
    createdUserIds.push(user.id);
    return generateAccessToken({ id: user.id, role });
}

async function createTestJob(overrides = {}) {
    const job = await jobsRepository.create({
        jobName: `phase7-obs-job-${runId}`,
        payload: { testRun: runId, delayMs: 5 },
        priority: 1000,
        maxAttempts: 3,
        ...overrides,
    });
    createdJobIds.push(job.id);
    return job;
}

async function cleanup() {
    if (createdJobIds.length > 0) {
        await prisma.deadLetterJob.deleteMany({
            where: { originalJobId: { in: createdJobIds } },
        });
        await prisma.job.deleteMany({
            where: { id: { in: createdJobIds } },
        });
        createdJobIds.length = 0;
    }

    if (createdWorkerIds.length > 0) {
        await prisma.worker.deleteMany({
            where: { id: { in: createdWorkerIds } },
        });
        createdWorkerIds.length = 0;
    }

    if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({
            where: { id: { in: createdUserIds } },
        });
        createdUserIds.length = 0;
    }
}

test.before(async () => {
    server = http.createServer(loadApp());
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
});

test.afterEach(async () => {
    await cleanup();
    delete process.env.LOG_LEVEL;
    delete process.env.METRICS_PUBLIC;
    telemetry.resetTelemetry();
});

test.after(async () => {
    await cleanup();
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
});

test("1. X-Request-Id propagation and structured JSON logging for HTTP & worker lifecycle events", async () => {
    process.env.LOG_LEVEL = "info";

    const capturedLines = [];
    const origStdoutWrite = process.stdout.write.bind(process.stdout);
    const origStderrWrite = process.stderr.write.bind(process.stderr);

    const capture = (chunk) => {
        const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
        for (const line of text.split(/\r?\n/)) {
            if (line.trim().startsWith("{")) {
                try {
                    capturedLines.push(JSON.parse(line));
                } catch {
                    // ignore non-JSON test runner lines
                }
            }
        }
        return true;
    };

    process.stdout.write = capture;
    process.stderr.write = capture;

    try {
        // 1a. Generated UUID X-Request-Id when omitted, echoed when valid, replaced when unsafe
        const resAuto = await fetch(`${baseUrl}/health`);
        assert.equal(resAuto.status, 200);
        const generatedId = resAuto.headers.get("x-request-id");
        assert.match(
            generatedId,
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        );

        const customId = "req-corr-123_abc";
        const resEcho = await fetch(`${baseUrl}/`, {
            headers: { "x-request-id": customId },
        });
        assert.equal(resEcho.headers.get("x-request-id"), customId);

        const resSanitized = await fetch(`${baseUrl}/`, {
            headers: { "x-request-id": "bad id with spaces/<script>" },
        });
        assert.notEqual(
            resSanitized.headers.get("x-request-id"),
            "bad id with spaces/<script>"
        );

        // 1b. Worker lifecycle JSON logs: success, retry, DLQ, and expired-lease reclaim
        const successJob = await createTestJob({
            jobName: `phase7-ok-${runId}`,
            priority: 2000,
        });
        const failOnceThenDlqJob = await createTestJob({
            jobName: `phase7-fail-${runId}`,
            payload: { testRun: runId, simulateFailure: true, delayMs: 5 },
            priority: 1500,
            maxAttempts: 2,
        });
        const staleWorker = await prisma.worker.create({
            data: { workerName: `phase7-stale-owner-${runId}` },
        });
        createdWorkerIds.push(staleWorker.id);
        const expiredJob = await createTestJob({
            jobName: `phase7-expired-${runId}`,
            status: "PROCESSING",
            workerId: staleWorker.id,
            lockedAt: new Date(Date.now() - 60000),
            leaseExpiresAt: new Date(Date.now() - 1000),
            leaseVersion: 1,
            attempts: 1,
            totalAttempts: 1,
            priority: 1000,
            maxAttempts: 3,
        });

        const controller = new AbortController();
        const workerPromise = startWorker({
            workerName: `phase7-log-worker-${runId}`,
            concurrency: 1,
            pollIntervalMs: 25,
            leaseDurationMs: 30000,
            leaseRenewalIntervalMs: 5000,
            reaperIntervalMs: 5000,
            jobTimeoutMs: 5000,
            registerSignals: false,
            disconnectOnStop: false,
            shutdownSignal: controller.signal,
            onReady: ({ worker }) => {
                createdWorkerIds.push(worker.id);
            },
        });

        // Wait for failOnceThenDlqJob attempt 1 -> PENDING, then make it immediately ready for attempt 2 -> FAILED (DLQ)
        await waitUntil(async () => {
            const j = await jobsRepository.findById(failOnceThenDlqJob.id);
            return j && j.status === "PENDING" && j.attempts === 1;
        });
        await prisma.job.update({
            where: { id: failOnceThenDlqJob.id },
            data: { nextRunAt: new Date(Date.now() - 1000) },
        });

        await waitUntil(async () => {
            const [j1, j2, j3] = await Promise.all([
                jobsRepository.findById(successJob.id),
                jobsRepository.findById(failOnceThenDlqJob.id),
                jobsRepository.findById(expiredJob.id),
            ]);
            return (
                j1?.status === "COMPLETED" &&
                j2?.status === "FAILED" &&
                j3?.status === "COMPLETED"
            );
        });

        controller.abort();
        await workerPromise;
    } finally {
        process.stdout.write = origStdoutWrite;
        process.stderr.write = origStderrWrite;
    }

    const events = new Set(capturedLines.map((e) => e.event));
    for (const expectedEvent of [
        "http_request_completed",
        "worker_registered",
        "lease_reclaimed",
        "job_claimed",
        "job_started",
        "job_completed",
        "job_failed",
        "job_retried",
        "job_moved_to_dlq",
        "worker_shutdown",
    ]) {
        assert.ok(
            events.has(expectedEvent),
            `Missing structured log event '${expectedEvent}'. Saw: ${Array.from(events).join(", ")}`
        );
    }

    const httpLog = capturedLines.find(
        (e) => e.event === "http_request_completed" && e.requestId === "req-corr-123_abc"
    );
    assert.ok(httpLog);
    assert.equal(httpLog.service, "api");
    assert.equal(httpLog.statusCode, 200);
    assert.equal(typeof httpLog.durationMs, "number");

    const claimedLog = capturedLines.find((e) => e.event === "job_claimed");
    assert.equal(claimedLog.service, "worker");
    assert.ok(claimedLog.jobId);
    assert.ok(claimedLog.workerId);
    assert.equal(typeof claimedLog.queueWaitMs, "number");
});

test("2. GET /api/metrics returns enriched queue depth, DLQ breakdown, worker health counts, and preserves existing fields", async () => {
    const adminToken = await createTokenForRole("ADMIN", "metrics");

    const baselineRes = await fetch(`${baseUrl}/api/metrics`, {
        headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(baselineRes.status, 200);
    const baseline = (await baselineRes.json()).data;

    // Seed: 1 ready pending, 1 delayed pending, 1 failed with 2 retries (totalAttempts=3) + 1 un-replayed DLQ, 1 healthy worker, 1 stale worker
    await createTestJob({ status: "PENDING", nextRunAt: new Date(Date.now() - 1000) });
    await createTestJob({ status: "PENDING", nextRunAt: new Date(Date.now() + 60000) });
    const failedJob = await createTestJob({
        status: "FAILED",
        attempts: 3,
        maxAttempts: 3,
        totalAttempts: 3,
    });
    await prisma.deadLetterJob.create({
        data: {
            originalJobId: failedJob.id,
            jobName: failedJob.jobName,
            payload: failedJob.payload,
            priority: 0,
            attempts: 3,
            maxAttempts: 3,
            failureReason: "Phase 7 metrics test",
            replayedAt: null,
        },
    });

    const healthyWorker = await prisma.worker.create({
        data: {
            workerName: `phase7-healthy-${runId}`,
            status: "ACTIVE",
            lastHeartBeat: new Date(),
        },
    });
    const staleWorker = await prisma.worker.create({
        data: {
            workerName: `phase7-stale-${runId}`,
            status: "ACTIVE",
            lastHeartBeat: new Date(Date.now() - 60000),
        },
    });
    createdWorkerIds.push(healthyWorker.id, staleWorker.id);

    telemetry.recordExecutionDuration(120);
    telemetry.recordExecutionDuration(80);
    telemetry.recordQueueWait(40);

    const res = await fetch(`${baseUrl}/api/metrics`, {
        headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()).data;

    // Preserved legacy sub-objects
    assert.equal(data.jobs.total, baseline.jobs.total + 3);
    assert.equal(data.jobs.pending, baseline.jobs.pending + 2);
    assert.equal(data.jobs.failed, baseline.jobs.failed + 1);
    assert.equal(data.workers.active, baseline.workers.active + 2);
    assert.equal(data.dlq.total, baseline.dlq.total + 1);

    // Enriched Phase 7 fields
    assert.equal(data.pendingJobs, data.jobs.pending);
    assert.equal(data.readyJobs, baseline.readyJobs + 1);
    assert.equal(data.delayedJobs, baseline.delayedJobs + 1);
    assert.equal(data.processingJobs, data.jobs.processing);
    assert.equal(data.completedJobs, data.jobs.completed);
    assert.equal(data.failedJobs, data.jobs.failed);
    assert.equal(data.totalJobs, data.jobs.total);
    assert.equal(data.dlqCount, baseline.dlqCount + 1);
    assert.equal(data.activeDlqCount, baseline.activeDlqCount + 1);
    assert.equal(data.totalDlqCount, baseline.totalDlqCount + 1);
    assert.equal(data.totalRetries, baseline.totalRetries + 2);
    assert.equal(data.activeWorkers, baseline.activeWorkers + 1);
    assert.equal(data.staleWorkers, baseline.staleWorkers + 1);
    assert.equal(data.inactiveWorkers, baseline.inactiveWorkers);
    assert.equal(data.totalWorkers, baseline.totalWorkers + 2);
    assert.equal(data.avgExecutionDurationMs, 100);
    assert.equal(data.avgQueueWaitMs, 40);
});

test("3. GET /metrics Prometheus endpoint enforces ADMIN RBAC (unless METRICS_PUBLIC=true) and exposes Prometheus text format", async () => {
    const devToken = await createTokenForRole("DEVELOPER", "prom-dev");
    const adminToken = await createTokenForRole("ADMIN", "prom-admin");

    const anon = await fetch(`${baseUrl}/metrics`);
    assert.equal(anon.status, 401);

    const dev = await fetch(`${baseUrl}/metrics`, {
        headers: { authorization: `Bearer ${devToken}` },
    });
    assert.equal(dev.status, 403);

    const admin = await fetch(`${baseUrl}/metrics`, {
        headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(admin.status, 200);
    assert.match(admin.headers.get("content-type"), /^text\/plain; version=0\.0\.4/);

    const text = await admin.text();
    for (const metricLine of [
        'queueforge_jobs_total{status="pending"}',
        'queueforge_jobs_total{status="processing"}',
        'queueforge_jobs_total{status="completed"}',
        'queueforge_jobs_total{status="failed"}',
        "queueforge_dlq_total ",
        'queueforge_workers_total{status="active"}',
        'queueforge_workers_total{status="stale"}',
        'queueforge_workers_total{status="inactive"}',
        "queueforge_job_duration_ms_avg ",
        "queueforge_queue_wait_ms_avg ",
    ]) {
        assert.ok(text.includes(metricLine), `Missing Prometheus metric: ${metricLine}`);
    }

    // METRICS_PUBLIC=true permits unauthenticated scraping
    process.env.METRICS_PUBLIC = "true";
    const pub = await fetch(`${baseUrl}/metrics`);
    assert.equal(pub.status, 200);
});

test("4. GET /api/workers and GET /api/workers/:id flag isHealthy accurately based on heartbeat staleness", async () => {
    const adminToken = await createTokenForRole("ADMIN", "workers");

    const healthyWorker = await prisma.worker.create({
        data: {
            workerName: `phase7-w-fresh-${runId}`,
            status: "ACTIVE",
            lastHeartBeat: new Date(),
        },
    });
    const staleWorker = await prisma.worker.create({
        data: {
            workerName: `phase7-w-stale-${runId}`,
            status: "ACTIVE",
            lastHeartBeat: new Date(Date.now() - 45000),
        },
    });
    const inactiveWorker = await prisma.worker.create({
        data: {
            workerName: `phase7-w-inactive-${runId}`,
            status: "INACTIVE",
            lastHeartBeat: new Date(),
        },
    });
    createdWorkerIds.push(healthyWorker.id, staleWorker.id, inactiveWorker.id);

    const listRes = await fetch(`${baseUrl}/api/workers`, {
        headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(listRes.status, 200);
    const workers = (await listRes.json()).data;

    const byId = new Map(workers.map((w) => [w.id, w]));
    assert.equal(byId.get(healthyWorker.id).isHealthy, true);
    assert.equal(byId.get(staleWorker.id).isHealthy, false);
    assert.equal(byId.get(inactiveWorker.id).isHealthy, false);

    const singleStaleRes = await fetch(`${baseUrl}/api/workers/${staleWorker.id}`, {
        headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(singleStaleRes.status, 200);
    assert.equal((await singleStaleRes.json()).data.isHealthy, false);
});
