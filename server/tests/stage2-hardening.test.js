const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");
const bcrypt = require("bcrypt");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

process.env.JWT_ACCESS_SECRET = "stage2-test-access-secret-32-chars-min";
process.env.JWT_REFRESH_SECRET = "stage2-test-refresh-secret-32-chars-min";
process.env.JWT_ACCESS_EXPIRES_IN = "15m";
process.env.JWT_REFRESH_EXPIRES_IN = "7d";
process.env.CORS_ORIGIN = "http://localhost:5173";

const prisma = require("../src/config/prisma");
const authRepository = require("../src/modules/auth/auth.repository");
const workersRepository = require("../src/modules/workers/workers.repository");

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createdUserIds = [];
const createdJobIds = [];
const createdWorkerIds = [];

const loadApp = () => {
    delete require.cache[require.resolve("../src/app")];
    return require("../src/app");
};

const cleanup = async () => {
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
        await prisma.session.deleteMany({
            where: { userId: { in: createdUserIds } },
        });
        await prisma.user.deleteMany({
            where: { id: { in: createdUserIds } },
        });
        createdUserIds.length = 0;
    }
};

test.afterEach(async () => {
    await cleanup();
});

test.after(async () => {
    await cleanup();
    await prisma.$disconnect();
});

test("SEC-14: pruneExpiredSessions removes expired and stale revoked sessions while preserving active and recent rotation rows", async () => {
    const user = await prisma.user.create({
        data: {
            name: "Stage2 Prune User",
            email: `stage2-prune-${runId}@example.test`,
            password: await bcrypt.hash("Stage2Pass!1", 10),
        },
    });
    createdUserIds.push(user.id);

    const now = Date.now();
    const expiredSession = await authRepository.createSession({
        userId: user.id,
        tokenHash: `expired-${runId}`,
        familyId: `fam-exp-${runId}`,
        expiresAt: new Date(now - 60_000),
    });
    const staleRevokedSession = await authRepository.createSession({
        userId: user.id,
        tokenHash: `stale-revoked-${runId}`,
        familyId: `fam-stale-${runId}`,
        expiresAt: new Date(now + 86_400_000),
        revokedAt: new Date(now - 10 * 24 * 60 * 60 * 1000),
    });
    const recentRevokedSession = await authRepository.createSession({
        userId: user.id,
        tokenHash: `recent-revoked-${runId}`,
        familyId: `fam-recent-${runId}`,
        expiresAt: new Date(now + 86_400_000),
        revokedAt: new Date(now - 60_000),
        replacedByTokenHash: `active-${runId}`,
    });
    const activeSession = await authRepository.createSession({
        userId: user.id,
        tokenHash: `active-${runId}`,
        familyId: `fam-recent-${runId}`,
        expiresAt: new Date(now + 86_400_000),
    });

    const deletedCount = await authRepository.pruneExpiredSessions();
    assert.ok(deletedCount >= 2, `Expected at least 2 pruned sessions, got ${deletedCount}`);

    const remaining = await prisma.session.findMany({ where: { userId: user.id } });
    const remainingIds = new Set(remaining.map((s) => s.id));
    assert.ok(!remainingIds.has(expiredSession.id), "Expired session should be deleted");
    assert.ok(!remainingIds.has(staleRevokedSession.id), "Stale revoked session should be deleted");
    assert.ok(
        remainingIds.has(recentRevokedSession.id),
        "Recently revoked session must stay for reuse detection"
    );
    assert.ok(remainingIds.has(activeSession.id), "Active session must stay");
});

test("SEC-15 & SEC-16: /openapi.yaml caches async file reads and /api/auth does not consume general /api rate limit", async () => {
    process.env.API_RATE_LIMIT_MAX = "2";
    process.env.AUTH_RATE_LIMIT_MAX = "10";

    const origReadFile = fs.promises.readFile;
    let openApiReads = 0;
    fs.promises.readFile = async (...args) => {
        if (String(args[0]).endsWith("openapi.yaml")) {
            openApiReads += 1;
        }
        return origReadFile.apply(fs.promises, args);
    };

    const app = loadApp();
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
        const spec1 = await fetch(`${baseUrl}/openapi.yaml`);
        const spec2 = await fetch(`${baseUrl}/api/docs/openapi.yaml`);
        assert.equal(spec1.status, 200);
        assert.equal(spec2.status, 200);
        assert.equal(openApiReads, 1, "OpenAPI YAML should only be read once and cached in memory");

        // Exhaust 3 auth attempts: should NOT burn any of the 2 general /api limiter slots.
        for (let i = 0; i < 3; i += 1) {
            const res = await fetch(`${baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ email: `missing-${runId}@example.test`, password: "wrong" }),
            });
            assert.equal(res.status, 401);
        }

        // General /api limiter still has its full budget of 2 before returning 429 on the 3rd request.
        const j1 = await fetch(`${baseUrl}/api/jobs`);
        const j2 = await fetch(`${baseUrl}/api/jobs`);
        const j3 = await fetch(`${baseUrl}/api/jobs`);
        assert.equal(j1.status, 401);
        assert.equal(j2.status, 401);
        assert.equal(j3.status, 429);
    } finally {
        fs.promises.readFile = origReadFile;
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
        process.env.API_RATE_LIMIT_MAX = "100000";
        process.env.AUTH_RATE_LIMIT_MAX = "1000";
    }
});

test("PostgreSQL clock consistency: worker heartbeat update uses DB NOW()", async () => {
    const worker = await workersRepository.createWorker(`stage2-clock-${runId}`);
    createdWorkerIds.push(worker.id);

    const beforeDb = await workersRepository.getDbNow();
    const updated = await workersRepository.updateHeartbeat(worker.id);
    const afterDb = await workersRepository.getDbNow();

    assert.ok(updated.lastHeartBeat instanceof Date);
    assert.ok(updated.lastHeartBeat.getTime() >= beforeDb.getTime() - 1000);
    assert.ok(updated.lastHeartBeat.getTime() <= afterDb.getTime() + 1000);
});

test("Graceful SIGTERM shutdown finishes active in-flight job, marks worker INACTIVE, and exits cleanly", async () => {
    const inFlightJob = await prisma.job.create({
        data: {
            jobName: `stage2-sigterm-inflight-${runId}`,
            payload: { delayMs: 250, testRun: runId },
            priority: 100,
        },
    });
    const queuedJob = await prisma.job.create({
        data: {
            jobName: `stage2-sigterm-queued-${runId}`,
            payload: { delayMs: 50, testRun: runId },
            priority: 1,
        },
    });
    createdJobIds.push(inFlightJob.id, queuedJob.id);

    const workerName = `stage2-sigterm-worker-${runId}`;
    const childScript = `
        const path = require("node:path");
        require("dotenv").config({ path: path.resolve(".env") });
        const { validateServerEnv } = require("./src/config/env");
        validateServerEnv({ requireJwt: false, requireDb: true });
        const { startWorker } = require("./src/worker/worker");
        const { processJob } = require("./src/worker/processor");

        process.on("message", (msg) => {
            if (msg === "SIGTERM") {
                process.emit("SIGTERM");
            }
        });

        startWorker({
            workerName: ${JSON.stringify(workerName)},
            concurrency: 1,
            pollIntervalMs: 25,
            leaseDurationMs: 30000,
            leaseRenewalIntervalMs: 5000,
            reaperIntervalMs: 10000,
            jobTimeoutMs: 5000,
            registerSignals: true,
            disconnectOnStop: true,
            onReady: ({ worker }) => {
                process.send?.({ type: "ready", workerId: worker.id });
            },
            processorFn: async (job, opts) => {
                process.send?.({ type: "job_started", jobId: job.id });
                await processJob(job, opts);
            },
        })
            .then(() => process.exit(0))
            .catch((err) => {
                console.error(err);
                process.exit(1);
            });
    `;

    const serverDir = path.resolve(__dirname, "..");
    const child = spawn(process.execPath, ["-e", childScript], {
        cwd: serverDir,
        stdio: ["ignore", "pipe", "pipe", "ipc"],
    });

    let stderr = "";
    child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
    });

    const exitResult = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            child.kill("SIGKILL");
            reject(new Error(`SIGTERM child test timed out. stderr: ${stderr}`));
        }, 15000);

        child.on("message", (msg) => {
            if (msg?.type === "ready" && msg.workerId) {
                createdWorkerIds.push(msg.workerId);
            }
            if (msg?.type === "job_started" && msg.jobId === inFlightJob.id) {
                if (process.platform === "win32") {
                    child.send("SIGTERM");
                } else {
                    child.kill("SIGTERM");
                }
            }
        });

        child.on("exit", (code, signal) => {
            clearTimeout(timeout);
            resolve({ code, signal });
        });

        child.on("error", (err) => {
            clearTimeout(timeout);
            reject(err);
        });
    });

    assert.equal(exitResult.code, 0, `Worker child exited with ${exitResult.code}. stderr: ${stderr}`);
    assert.equal(exitResult.signal, null);

    const [persistedInFlight, persistedQueued, persistedWorker] = await Promise.all([
        prisma.job.findUnique({ where: { id: inFlightJob.id } }),
        prisma.job.findUnique({ where: { id: queuedJob.id } }),
        prisma.worker.findFirst({ where: { workerName } }),
    ]);

    assert.equal(persistedInFlight.status, "COMPLETED");
    assert.equal(persistedInFlight.workerId, null);
    assert.equal(persistedQueued.status, "PENDING");
    assert.equal(persistedQueued.attempts, 0);
    assert.equal(persistedWorker.status, "INACTIVE");
});
