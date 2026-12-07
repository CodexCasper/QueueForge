const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const prisma = require("../src/config/prisma");
const jobsRepository = require("../src/modules/jobs/jobs.repository");
const dlqRepository = require("../src/modules/dlq/dlq.repository");
const workersRepository = require("../src/modules/workers/workers.repository");

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createdJobIds = [];
const createdWorkerIds = [];

async function createTestWorker(suffix) {
    const worker = await workersRepository.createWorker(
        `phase2-test-worker-${runId}-${suffix}`
    );
    createdWorkerIds.push(worker.id);
    return worker;
}

async function createTestJob(overrides = {}) {
    const job = await jobsRepository.create({
        jobName: `phase2-test-job-${runId}`,
        payload: { testRun: runId },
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

test.afterEach(async () => {
    await cleanupTestRecords();
});

test.after(async () => {
    await cleanupTestRecords();
    await prisma.$disconnect();
});

test("1. Concurrent claimNextJob calls claim distinct jobs and increment attempts, totalAttempts, and leaseVersion", async () => {
    const workerA = await createTestWorker("A");
    const workerB = await createTestWorker("B");

    const job1 = await createTestJob({ jobName: `phase2-concurrent-1-${runId}` });
    const job2 = await createTestJob({ jobName: `phase2-concurrent-2-${runId}` });

    const [claimedA, claimedB] = await Promise.all([
        jobsRepository.claimNextJob(workerA.id, 30000),
        jobsRepository.claimNextJob(workerB.id, 30000),
    ]);

    assert.ok(claimedA, "Worker A should claim a job");
    assert.ok(claimedB, "Worker B should claim a job");
    assert.notEqual(claimedA.id, claimedB.id, "Workers must claim distinct jobs");
    assert.deepEqual(
        [claimedA.id, claimedB.id].sort(),
        [job1.id, job2.id].sort()
    );

    for (const claimed of [claimedA, claimedB]) {
        assert.equal(claimed.status, "PROCESSING");
        assert.equal(claimed.attempts, 1);
        assert.equal(claimed.totalAttempts, 1);
        assert.equal(claimed.leaseVersion, 1);
        assert.ok(claimed.lockedAt instanceof Date);
        assert.ok(claimed.leaseExpiresAt instanceof Date);
        assert.ok(claimed.leaseExpiresAt.getTime() > claimed.lockedAt.getTime());
    }
    assert.equal(claimedA.workerId, workerA.id);
    assert.equal(claimedB.workerId, workerB.id);
});

test("2. Retry backoff schedules PENDING with nextRunAt > now and prevents early claiming", async () => {
    const worker = await createTestWorker("backoff");
    const job = await createTestJob({ maxAttempts: 3 });

    const claimed = await jobsRepository.claimNextJob(worker.id, 30000);
    assert.equal(claimed.id, job.id);
    assert.equal(claimed.attempts, 1);

    const beforeFail = new Date();
    const failResult = await jobsRepository.failJob(
        claimed.id,
        worker.id,
        claimed.leaseVersion,
        "Transient network error"
    );

    assert.equal(failResult.updated, true);
    assert.equal(failResult.outcome, "RETRY_SCHEDULED");
    assert.ok(failResult.delayMs >= 1);
    assert.equal(failResult.job.status, "PENDING");
    assert.equal(failResult.job.workerId, null);
    assert.equal(failResult.job.lockedAt, null);
    assert.equal(failResult.job.leaseExpiresAt, null);
    assert.equal(failResult.job.lastError, "Transient network error");
    assert.ok(
        failResult.job.nextRunAt.getTime() > beforeFail.getTime(),
        "nextRunAt must be scheduled in the future"
    );

    // Attempting to claim immediately must not pick up the backed-off job
    const earlyClaim = await jobsRepository.claimNextJob(worker.id, 30000);
    assert.equal(earlyClaim, null);
});

test("3. Fencing rejects stale worker lease renewal, completion, and failure after lease expiry and reclamation", async () => {
    const workerStale = await createTestWorker("stale");
    const workerNew = await createTestWorker("new");
    const job = await createTestJob({ maxAttempts: 3 });

    // Claim with a very short lease that expires immediately in DB
    const staleClaim = await jobsRepository.claimNextJob(workerStale.id, 1);
    assert.equal(staleClaim.leaseVersion, 1);

    // Wait briefly so leaseExpiresAt < NOW()
    await new Promise((r) => setTimeout(r, 30));

    // Reclaim expired job
    const reap = await jobsRepository.reclaimExpiredJobs();
    assert.ok(reap.reclaimedIds.includes(job.id));
    assert.equal(reap.requeuedCount >= 1, true);

    // New worker claims the reclaimed job (leaseVersion becomes 3: 1 on initial claim, 2 on reclaim, 3 on re-claim)
    const newClaim = await jobsRepository.claimNextJob(workerNew.id, 30000);
    assert.equal(newClaim.id, job.id);
    assert.equal(newClaim.workerId, workerNew.id);
    assert.ok(newClaim.leaseVersion > staleClaim.leaseVersion);

    // Stale worker attempts to renew, complete, or fail with outdated leaseVersion -> all fenced out
    const renewed = await jobsRepository.renewJobLease(
        job.id,
        workerStale.id,
        staleClaim.leaseVersion,
        30000
    );
    assert.equal(renewed, false);

    const completed = await jobsRepository.completeJob(
        job.id,
        workerStale.id,
        staleClaim.leaseVersion
    );
    assert.equal(completed, false);

    const failed = await jobsRepository.failJob(
        job.id,
        workerStale.id,
        staleClaim.leaseVersion,
        "Stale worker error"
    );
    assert.equal(failed.updated, false);
    assert.equal(failed.outcome, "STALE_LEASE");

    // Verify new worker still owns the job and can complete it
    const completedByOwner = await jobsRepository.completeJob(
        job.id,
        workerNew.id,
        newClaim.leaseVersion
    );
    assert.equal(completedByOwner, true);

    const finalJob = await jobsRepository.findById(job.id);
    assert.equal(finalJob.status, "COMPLETED");
});

test("4. Lease reaper requeues remaining-attempt jobs and archives exhausted expired jobs to DLQ", async () => {
    const worker = await createTestWorker("reaper");

    const retryableJob = await createTestJob({ maxAttempts: 3 });
    const exhaustedJob = await createTestJob({ maxAttempts: 1 });

    // Claim both with 1ms lease
    await jobsRepository.claimNextJob(worker.id, 1);
    await jobsRepository.claimNextJob(worker.id, 1);

    await new Promise((r) => setTimeout(r, 30));

    const reap = await jobsRepository.reclaimExpiredJobs();
    assert.ok(reap.reclaimedIds.includes(retryableJob.id));
    assert.ok(reap.reclaimedIds.includes(exhaustedJob.id));

    const reloadedRetryable = await jobsRepository.findById(retryableJob.id);
    assert.equal(reloadedRetryable.status, "PENDING");
    assert.equal(reloadedRetryable.workerId, null);
    assert.equal(reloadedRetryable.lockedAt, null);
    assert.equal(reloadedRetryable.leaseExpiresAt, null);
    assert.equal(reloadedRetryable.leaseVersion, 2);
    assert.equal(reloadedRetryable.lastError, "Lease expired before completion");

    const reloadedExhausted = await jobsRepository.findById(exhaustedJob.id);
    assert.equal(reloadedExhausted.status, "FAILED");
    assert.equal(reloadedExhausted.workerId, null);
    assert.equal(reloadedExhausted.lastError, "Lease expired before completion");

    const dlqEntries = await prisma.deadLetterJob.findMany({
        where: { originalJobId: exhaustedJob.id },
    });
    assert.equal(dlqEntries.length, 1);
    assert.equal(dlqEntries[0].failureReason, "Lease expired before completion");
    assert.equal(dlqEntries[0].replayedAt, null);
});

test("5. Archive DLQ preserves original Job row on exhaustion and replayDLQJob requeues same Job while preserving totalAttempts", async () => {
    const worker = await createTestWorker("dlq-archive");
    const job = await createTestJob({ maxAttempts: 2 });

    // Attempt 1 -> fail (retry scheduled)
    const claim1 = await jobsRepository.claimNextJob(worker.id, 30000);
    assert.equal(claim1.attempts, 1);
    assert.equal(claim1.totalAttempts, 1);

    const fail1 = await jobsRepository.failJob(
        claim1.id,
        worker.id,
        claim1.leaseVersion,
        "First failure"
    );
    assert.equal(fail1.outcome, "RETRY_SCHEDULED");

    // Make job immediately ready for attempt 2
    await prisma.job.update({
        where: { id: job.id },
        data: { nextRunAt: new Date(Date.now() - 1000) },
    });

    // Attempt 2 -> exhaust maxAttempts -> archived to DLQ while preserving Job row
    const claim2 = await jobsRepository.claimNextJob(worker.id, 30000);
    assert.equal(claim2.id, job.id);
    assert.equal(claim2.attempts, 2);
    assert.equal(claim2.totalAttempts, 2);

    const fail2 = await jobsRepository.failJob(
        claim2.id,
        worker.id,
        claim2.leaseVersion,
        "Final failure"
    );
    assert.equal(fail2.updated, true);
    assert.equal(fail2.outcome, "MOVED_TO_DLQ");
    assert.equal(fail2.job.id, job.id);
    assert.equal(fail2.job.status, "FAILED");
    assert.equal(fail2.job.lastError, "Final failure");
    assert.equal(fail2.deadLetterJob.originalJobId, job.id);
    assert.equal(fail2.deadLetterJob.replayedAt, null);

    // Original Job row still exists in DB
    const persistedJob = await jobsRepository.findById(job.id);
    assert.ok(persistedJob);
    assert.equal(persistedJob.status, "FAILED");

    // Replay DLQ entry -> resets same Job to PENDING, attempts=0, preserves totalAttempts=2, sets replayedAt
    const replayResult = await dlqRepository.replayDLQJob(fail2.deadLetterJob.id);
    assert.equal(replayResult.status, "REPLAYED");
    assert.equal(replayResult.job.id, job.id);
    assert.equal(replayResult.job.status, "PENDING");
    assert.equal(replayResult.job.attempts, 0);
    assert.equal(replayResult.job.totalAttempts, 2);
    assert.ok(replayResult.deadLetterJob.replayedAt instanceof Date);

    // Second replay of the same DLQ record is rejected with ALREADY_REPLAYED
    const duplicateReplay = await dlqRepository.replayDLQJob(fail2.deadLetterJob.id);
    assert.equal(duplicateReplay.status, "ALREADY_REPLAYED");

    // Claiming after replay increments attempts to 1 and totalAttempts to 3
    const claim3 = await jobsRepository.claimNextJob(worker.id, 30000);
    assert.equal(claim3.id, job.id);
    assert.equal(claim3.attempts, 1);
    assert.equal(claim3.totalAttempts, 3);
});
