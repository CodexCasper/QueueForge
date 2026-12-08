const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const bcrypt = require("bcrypt");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

process.env.JWT_ACCESS_SECRET = "phase5-fi-access-secret";
process.env.JWT_REFRESH_SECRET = "phase5-fi-refresh-secret";
process.env.JWT_ACCESS_EXPIRES_IN = "15m";
process.env.JWT_REFRESH_EXPIRES_IN = "7d";
process.env.CORS_ORIGIN = "http://localhost:5173";
process.env.AUTH_RATE_LIMIT_MAX = "1000";
process.env.API_RATE_LIMIT_MAX = "100000";

const prisma = require("../src/config/prisma");
const jobsRepository = require("../src/modules/jobs/jobs.repository");
const workersRepository = require("../src/modules/workers/workers.repository");
const { startWorker } = require("../src/worker/worker");
const { generateAccessToken } = require("../src/config/jwt");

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

async function createAdminToken(suffix) {
    const user = await prisma.user.create({
        data: {
            name: `Phase5 Admin ${suffix}`,
            email: `phase5-admin-${runId}-${suffix}@example.test`,
            password: await bcrypt.hash("AdminPassword!1", 10),
            role: "ADMIN",
        },
    });
    createdUserIds.push(user.id);
    return generateAccessToken({ id: user.id, role: "ADMIN" });
}

async function createTestJob(overrides = {}) {
    const job = await jobsRepository.create({
        jobName: `phase5-fi-job-${runId}`,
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
});

test.after(async () => {
    await cleanup();
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
});

test("1. Mid-job worker crash recovery via lease reaper and zombie worker fencing", async () => {
    const workerA = await workersRepository.createWorker(
        `phase5-crash-A-${runId}`
    );
    createdWorkerIds.push(workerA.id);

    const job = await createTestJob({ maxAttempts: 3 });

    // Worker A claims job with a 120ms lease and abruptly crashes (never releases or marks INACTIVE)
    const staleClaim = await jobsRepository.claimNextJob(workerA.id, 120);
    assert.equal(staleClaim.id, job.id);
    assert.equal(staleClaim.leaseVersion, 1);
    assert.equal(staleClaim.status, "PROCESSING");

    // Wait past lease expiration
    await new Promise((r) => setTimeout(r, 170));

    // Worker B starts up; its reaper reclaims the expired job, increments leaseVersion, and completes it
    const controllerB = new AbortController();
    const workerBPromise = startWorker({
        workerName: `phase5-recover-B-${runId}`,
        concurrency: 1,
        pollIntervalMs: 30,
        reaperIntervalMs: 30,
        leaseDurationMs: 30000,
        leaseRenewalIntervalMs: 5000,
        jobTimeoutMs: 5000,
        registerSignals: false,
        disconnectOnStop: false,
        shutdownSignal: controllerB.signal,
        onReady: ({ worker }) => {
            createdWorkerIds.push(worker.id);
        },
        processorFn: async () => {
            await new Promise((r) => setTimeout(r, 10));
        },
    });

    await waitUntil(async () => {
        const current = await jobsRepository.findById(job.id);
        return current && current.status === "COMPLETED";
    });

    controllerB.abort();
    await workerBPromise;

    const completedJob = await jobsRepository.findById(job.id);
    assert.equal(completedJob.status, "COMPLETED");
    assert.ok(
        completedJob.leaseVersion >= 3,
        "leaseVersion must advance on reclaim and re-claim"
    );

    // Zombie Worker A wakes up late with stale leaseVersion -> all mutations fenced out
    const renewed = await jobsRepository.renewJobLease(
        job.id,
        workerA.id,
        staleClaim.leaseVersion,
        30000
    );
    assert.equal(renewed, false);

    const completedStale = await jobsRepository.completeJob(
        job.id,
        workerA.id,
        staleClaim.leaseVersion
    );
    assert.equal(completedStale, false);

    const failedStale = await jobsRepository.failJob(
        job.id,
        workerA.id,
        staleClaim.leaseVersion,
        "Late zombie error"
    );
    assert.equal(failedStale.updated, false);
    assert.equal(failedStale.outcome, "STALE_LEASE");

    // Final COMPLETED state remains untouched
    const finalJob = await jobsRepository.findById(job.id);
    assert.equal(finalJob.status, "COMPLETED");
    assert.equal(finalJob.workerId, null);
});

async function driveExhaustionWithBackoffChecks(jobId, expectedStartTotalAttempts) {
    const controller = new AbortController();
    let seenAttempts = 0;

    const workerPromise = startWorker({
        workerName: `phase5-exhaust-${runId}-${expectedStartTotalAttempts}`,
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

    // Advance nextRunAt after verifying exponential backoff scheduled it in the future
    for (let attempt = 1; attempt <= 2; attempt += 1) {
        const before = Date.now();
        await waitUntil(async () => {
            const j = await jobsRepository.findById(jobId);
            return j && j.status === "PENDING" && j.attempts === attempt;
        });
        const afterRetry = await jobsRepository.findById(jobId);
        assert.ok(
            afterRetry.nextRunAt.getTime() > before - 1000,
            `Attempt ${attempt} backoff should schedule nextRunAt in the future`
        );
        seenAttempts = afterRetry.attempts;
        await prisma.job.update({
            where: { id: jobId },
            data: { nextRunAt: new Date(Date.now() - 1000) },
        });
    }

    assert.equal(seenAttempts, 2);

    // Wait for 3rd and final failure -> FAILED + DeadLetterJob
    await waitUntil(async () => {
        const j = await jobsRepository.findById(jobId);
        return j && j.status === "FAILED" && j.attempts === 3;
    });

    controller.abort();
    await workerPromise;
}

test("2, 3, 4. Retry exhaustion -> Archive DLQ (Restrict FK) -> Concurrent 2-Admin replay race -> Second exhaustion preserves multi-DLQ history", async () => {
    const adminToken1 = await createAdminToken("1");
    const adminToken2 = await createAdminToken("2");

    const job = await createTestJob({
        payload: { testRun: runId, simulateFailure: true, delayMs: 5 },
        maxAttempts: 3,
    });

    // Scenario 2: Exhaust retries (1 -> 2 -> 3) -> Archive DLQ
    await driveExhaustionWithBackoffChecks(job.id, 0);

    const exhaustedJob = await jobsRepository.findById(job.id);
    assert.equal(exhaustedJob.status, "FAILED");
    assert.equal(exhaustedJob.attempts, 3);
    assert.equal(exhaustedJob.totalAttempts, 3);
    assert.equal(
        exhaustedJob.lastError,
        "simulated job failure for retry testing"
    );

    const dlqHistory1 = await prisma.deadLetterJob.findMany({
        where: { originalJobId: job.id },
    });
    assert.equal(dlqHistory1.length, 1);
    const firstDlq = dlqHistory1[0];
    assert.equal(firstDlq.replayedAt, null);

    // Verify onDelete: Restrict prevents deleting parent Job while DeadLetterJob exists
    await assert.rejects(
        () => prisma.job.delete({ where: { id: job.id } }),
        (err) => {
            const driverCode =
                err?.meta?.driverAdapterError?.cause?.originalCode;
            return (
                (err?.code === "P2003" ||
                    driverCode === "23001" ||
                    driverCode === "23503") &&
                /DeadLetterJob_originalJobId_fkey|RESTRICT|foreign key/i.test(
                    err.message
                )
            );
        }
    );

    // Scenario 3: Concurrent Two-Admin DLQ Replay Race over HTTP
    const [res1, res2] = await Promise.all([
        fetch(`${baseUrl}/api/dlq/${firstDlq.id}/replay`, {
            method: "PATCH",
            headers: { authorization: `Bearer ${adminToken1}` },
        }),
        fetch(`${baseUrl}/api/dlq/${firstDlq.id}/replay`, {
            method: "PATCH",
            headers: { authorization: `Bearer ${adminToken2}` },
        }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    assert.deepEqual(
        statuses,
        [200, 409],
        `Expected [200, 409] on concurrent replay race, got ${JSON.stringify(statuses)}`
    );

    // Same Job row was requeued (no duplicate Job created), attempts reset to 0, totalAttempts preserved at 3
    const replayedJob = await jobsRepository.findById(job.id);
    assert.equal(replayedJob.status, "PENDING");
    assert.equal(replayedJob.attempts, 0);
    assert.equal(replayedJob.totalAttempts, 3);

    const matchingJobs = await prisma.job.count({
        where: { id: job.id },
    });
    assert.equal(matchingJobs, 1);

    const updatedFirstDlq = await prisma.deadLetterJob.findUnique({
        where: { id: firstDlq.id },
    });
    assert.ok(updatedFirstDlq.replayedAt instanceof Date);

    // Scenario 4: Repeated failure after DLQ replay creates a 2nd DeadLetterJob record while keeping 1st intact
    await driveExhaustionWithBackoffChecks(job.id, 3);

    const twiceExhaustedJob = await jobsRepository.findById(job.id);
    assert.equal(twiceExhaustedJob.status, "FAILED");
    assert.equal(twiceExhaustedJob.attempts, 3);
    assert.equal(twiceExhaustedJob.totalAttempts, 6);

    const dlqHistory2 = await prisma.deadLetterJob.findMany({
        where: { originalJobId: job.id },
        orderBy: { failedAt: "asc" },
    });
    assert.equal(dlqHistory2.length, 2);
    assert.equal(dlqHistory2[0].id, firstDlq.id);
    assert.ok(dlqHistory2[0].replayedAt instanceof Date);
    assert.notEqual(dlqHistory2[1].id, firstDlq.id);
    assert.equal(dlqHistory2[1].replayedAt, null);
});
