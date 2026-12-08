const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const prisma = require("../src/config/prisma");
const jobsRepository = require("../src/modules/jobs/jobs.repository");
const { startWorker } = require("../src/worker/worker");

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createdJobIds = [];
const createdWorkerIds = [];

async function waitUntil(predicate, timeoutMs = 25000, intervalMs = 50) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (await predicate()) {
            return;
        }
        await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error(`Condition not met within ${timeoutMs}ms`);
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
}

test.afterEach(async () => {
    await cleanup();
});

test.after(async () => {
    await cleanup();
    await prisma.$disconnect();
});

test("100 mixed-priority jobs processed by 4 concurrent workers (12 total slots) with zero duplicates and priority ordering", async () => {
    // Seed lowest priority first so priority ordering cannot rely on insertion order.
    const priorities = [0, 10, 50, 100];
    const baseTime = Date.now() - 5000;
    let index = 0;

    for (const priority of priorities) {
        for (let i = 0; i < 25; i += 1) {
            const job = await jobsRepository.create({
                jobName: `phase5-scale-${runId}-p${priority}-${i}`,
                payload: { testRun: runId, priority, index },
                priority,
                maxAttempts: 3,
                createdAt: new Date(baseTime + index * 10),
            });
            createdJobIds.push(job.id);
            index += 1;
        }
    }

    assert.equal(createdJobIds.length, 100);

    const executionCounts = new Map();
    const executionOrderByPriority = new Map(priorities.map((p) => [p, []]));
    let claimSeq = 0;

    const controllers = Array.from({ length: 4 }, () => new AbortController());
    const workerPromises = controllers.map((controller, wIdx) =>
        startWorker({
            workerName: `phase5-scale-w${wIdx + 1}-${runId}`,
            concurrency: 3,
            pollIntervalMs: 30,
            leaseDurationMs: 30000,
            leaseRenewalIntervalMs: 5000,
            reaperIntervalMs: 5000,
            jobTimeoutMs: 10000,
            registerSignals: false,
            disconnectOnStop: false,
            shutdownSignal: controller.signal,
            onReady: ({ worker }) => {
                createdWorkerIds.push(worker.id);
            },
            processorFn: async (job) => {
                const seq = ++claimSeq;
                executionCounts.set(job.id, (executionCounts.get(job.id) || 0) + 1);
                if (executionOrderByPriority.has(job.priority)) {
                    executionOrderByPriority.get(job.priority).push(seq);
                }
                await new Promise((r) => setTimeout(r, 15));
            },
        })
    );

    await waitUntil(async () => {
        const completedCount = await prisma.job.count({
            where: {
                id: { in: createdJobIds },
                status: "COMPLETED",
            },
        });
        return completedCount === 100;
    });

    for (const controller of controllers) {
        controller.abort();
    }
    await Promise.all(workerPromises);

    // 1. Zero duplicate executions and exact DB state on all 100 jobs
    assert.equal(executionCounts.size, 100);
    for (const id of createdJobIds) {
        assert.equal(executionCounts.get(id), 1, `Job ${id} executed more than once`);
    }

    const dbJobs = await prisma.job.findMany({
        where: { id: { in: createdJobIds } },
    });
    assert.equal(dbJobs.length, 100);
    for (const job of dbJobs) {
        assert.equal(job.status, "COMPLETED");
        assert.equal(job.attempts, 1);
        assert.equal(job.totalAttempts, 1);
        assert.equal(job.workerId, null);
        assert.equal(job.lockedAt, null);
        assert.equal(job.leaseExpiresAt, null);
    }

    // 2. Higher-priority jobs claimed earlier on average than lower-priority jobs
    const avgSeq = (p) => {
        const seqs = executionOrderByPriority.get(p);
        assert.equal(seqs.length, 25);
        return seqs.reduce((a, b) => a + b, 0) / seqs.length;
    };
    const avg100 = avgSeq(100);
    const avg50 = avgSeq(50);
    const avg10 = avgSeq(10);
    const avg0 = avgSeq(0);

    assert.ok(
        avg100 < avg50 && avg50 < avg10 && avg10 < avg0,
        `Expected priority order avg100(${avg100}) < avg50(${avg50}) < avg10(${avg10}) < avg0(${avg0})`
    );

    // 3. All 4 workers deregistered cleanly as INACTIVE
    assert.equal(createdWorkerIds.length, 4);
    const workers = await prisma.worker.findMany({
        where: { id: { in: createdWorkerIds } },
    });
    assert.equal(workers.length, 4);
    assert.ok(workers.every((w) => w.status === "INACTIVE"));
});
