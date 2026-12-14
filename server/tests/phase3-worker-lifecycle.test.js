const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const prisma = require("../src/config/prisma");
const jobsRepository = require("../src/modules/jobs/jobs.repository");
const {
    startWorker,
    executeWithTimeout,
    getWorkerConfig,
} = require("../src/worker/worker");
const { processJob } = require("../src/worker/processor");

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createdJobIds = [];
const createdWorkerIds = [];

async function createTestJob(overrides = {}) {
    const job = await jobsRepository.create({
        jobName: `phase3-test-job-${runId}`,
        payload: { testRun: runId, delayMs: 50 },
        priority: 1000,
        maxAttempts: 3,
        ...overrides,
    });
    createdJobIds.push(job.id);
    return job;
}

async function cleanupTestRecords() {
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
}

async function waitForCondition(predicate, timeoutMs = 5000, intervalMs = 25) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (await predicate()) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

test.afterEach(async () => {
    await cleanupTestRecords();
});

test.after(async () => {
    await cleanupTestRecords();
    await prisma.$disconnect();
});

test("getWorkerConfig clamps WORKER_CONCURRENCY between 1 and 50", () => {
    assert.equal(getWorkerConfig({ concurrency: 0 }).concurrency, 1);
    assert.equal(getWorkerConfig({ concurrency: 999 }).concurrency, 50);
    assert.equal(getWorkerConfig({ concurrency: 5 }).concurrency, 5);
});

test("1. Per-job execution timeout rejects hung jobs, triggers retry/backoff, and clears timers when fast", async () => {
    let clearedCount = 0;
    const originalClearTimeout = global.clearTimeout;
    global.clearTimeout = (id) => {
        clearedCount += 1;
        return originalClearTimeout(id);
    };
    try {
        await executeWithTimeout(
            { id: "fast-1", jobName: "fast", payload: { delayMs: 10, timeoutMs: 500 } },
            processJob,
            30000
        );
        assert.ok(clearedCount >= 1, "Timeout timer must be cleared in finally");
    } finally {
        global.clearTimeout = originalClearTimeout;
    }

    const slowJob = await createTestJob({
        payload: { delayMs: 500, timeoutMs: 100 },
        maxAttempts: 3,
    });

    const shutdownController = new AbortController();
    const workerPromise = startWorker({
        workerName: `phase3-timeout-worker-${runId}`,
        concurrency: 1,
        pollIntervalMs: 30,
        leaseDurationMs: 30000,
        leaseRenewalIntervalMs: 5000,
        reaperIntervalMs: 10000,
        jobTimeoutMs: 5000,
        registerSignals: false,
        disconnectOnStop: false,
        shutdownSignal: shutdownController.signal,
        onReady: ({ worker }) => {
            createdWorkerIds.push(worker.id);
        },
        processorFn: async (job, opts) => {
            await processJob(job, opts);
        },
    });

    try {
        await waitForCondition(async () => {
            const updated = await jobsRepository.findById(slowJob.id);
            return (
                updated.status === "PENDING" &&
                updated.attempts === 1 &&
                typeof updated.lastError === "string" &&
                updated.lastError.includes("timed out after 100ms")
            );
        });
    } finally {
        shutdownController.abort();
        await workerPromise;
    }

    const finalJob = await jobsRepository.findById(slowJob.id);
    assert.equal(finalJob.status, "PENDING");
    assert.equal(finalJob.attempts, 1);
    assert.match(finalJob.lastError, /timed out after 100ms/);
});

test("2. Multi-slot worker concurrency processes multiple queued jobs concurrently without duplicate claims", async () => {
    const jobs = await Promise.all([
        createTestJob({ payload: { delayMs: 150 } }),
        createTestJob({ payload: { delayMs: 150 } }),
        createTestJob({ payload: { delayMs: 150 } }),
    ]);

    const executionCounts = new Map();
    let activeCount = 0;
    let peakActiveCount = 0;

    const shutdownController = new AbortController();
    const workerPromise = startWorker({
        workerName: `phase3-concurrent-worker-${runId}`,
        concurrency: 3,
        pollIntervalMs: 25,
        leaseDurationMs: 30000,
        leaseRenewalIntervalMs: 5000,
        reaperIntervalMs: 10000,
        jobTimeoutMs: 5000,
        registerSignals: false,
        disconnectOnStop: false,
        shutdownSignal: shutdownController.signal,
        onReady: ({ worker }) => {
            createdWorkerIds.push(worker.id);
        },
        processorFn: async (job, opts) => {
            executionCounts.set(job.id, (executionCounts.get(job.id) || 0) + 1);
            activeCount += 1;
            peakActiveCount = Math.max(peakActiveCount, activeCount);
            try {
                await processJob(job, opts);
            } finally {
                activeCount -= 1;
            }
        },
    });

    await waitForCondition(async () => {
        const current = await Promise.all(
            jobs.map((j) => jobsRepository.findById(j.id))
        );
        return current.every((j) => j.status === "COMPLETED");
    });

    shutdownController.abort();
    await workerPromise;

    assert.ok(
        peakActiveCount >= 2,
        `Expected concurrent execution across slots, got peakActiveCount=${peakActiveCount}`
    );
    for (const job of jobs) {
        assert.equal(executionCounts.get(job.id), 1);
        const persisted = await jobsRepository.findById(job.id);
        assert.equal(persisted.status, "COMPLETED");
        assert.equal(persisted.attempts, 1);
        assert.equal(persisted.totalAttempts, 1);
    }
});

test("3. Graceful shutdown stops claiming new jobs and waits for in-flight jobs to complete before marking worker INACTIVE", async () => {
    const inFlightJob = await createTestJob({ payload: { delayMs: 200 } });
    const queuedAfterShutdownJob = await createTestJob({
        priority: 500,
        payload: { delayMs: 50 },
    });

    let registeredWorkerId = null;
    let startedInFlight = false;
    const shutdownController = new AbortController();

    const workerPromise = startWorker({
        workerName: `phase3-shutdown-worker-${runId}`,
        concurrency: 1,
        pollIntervalMs: 25,
        leaseDurationMs: 30000,
        leaseRenewalIntervalMs: 5000,
        reaperIntervalMs: 10000,
        jobTimeoutMs: 5000,
        registerSignals: false,
        disconnectOnStop: false,
        shutdownSignal: shutdownController.signal,
        onReady: ({ worker }) => {
            registeredWorkerId = worker.id;
            createdWorkerIds.push(worker.id);
        },
        processorFn: async (job, opts) => {
            if (job.id === inFlightJob.id) {
                startedInFlight = true;
            }
            await processJob(job, opts);
        },
    });

    await waitForCondition(() => startedInFlight === true);

    // Trigger graceful shutdown while the first job is mid-execution
    shutdownController.abort();
    await workerPromise;

    const first = await jobsRepository.findById(inFlightJob.id);
    const second = await jobsRepository.findById(queuedAfterShutdownJob.id);
    const workerRecord = await prisma.worker.findUnique({
        where: { id: registeredWorkerId },
    });

    assert.equal(first.status, "COMPLETED");
    assert.equal(second.status, "PENDING");
    assert.equal(second.attempts, 0);
    assert.equal(workerRecord.status, "INACTIVE");
});
