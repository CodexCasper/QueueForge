const prisma = require("../../config/prisma");

const DEFAULT_LEASE_DURATION_MS = 30000;
const BASE_BACKOFF_MS = 5000;
const MAX_BACKOFF_MS = 900000;
const LEASE_EXPIRED_ERROR = "Lease expired before completion";

/**
 * Computes full-jitter exponential backoff delay in milliseconds.
 *
 * @param {number} attempts - Current attempt count (>= 1).
 * @returns {number} Delay in milliseconds.
 */
const computeBackoffDelayMs = (attempts) => {
    const exp = Math.max(0, attempts - 1);
    const cap = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, exp));
    return Math.max(1, Math.floor(Math.random() * cap));
};

/**
 *
 * @param {object} jobData - validated job fields
 * @returns {Promise<Object>} the created job
 */
const create = async (jobData) => {
    return await prisma.job.create({
        data: jobData,
    });
};

/**
 * Retrieve jobs, newest first.
 * @param {Object} [where={}] - Optional Prisma `where` filter (used for ownership scoping).
 * @returns {Promise<Object[]>} Matching jobs
 */
const findAll = async (where = {}, { limit = 100 } = {}) => {
    return prisma.job.findMany({
        where,
        orderBy: {
            createdAt: "desc",
        },
        take: limit,
    });
};

/**
 * Find a job by unique id
 * @param {string} id - job id
 * @returns {Promise<Object|null>} the job or null if not found
 */
const findById = async (id) => {
    return prisma.job.findUnique({
        where: {
            id,
        },
    });
};

/**
 * Updates a job's lifecycle status.
 *
 * @param {string} id - Job ID.
 * @param {"PENDING"|"PROCESSING"|"COMPLETED"|"FAILED"} status
 * @returns {Promise<Object>} The updated job.
 */
const updateStatus = async (id, status) => {
    return prisma.job.update({
        where: {
            id,
        },
        data: {
            status,
        },
    });
};

/**
 * Atomically claims the highest-priority ready pending job and acquires a fenced lease.
 *
 * @param {string|null} [workerId=null] - ID of the claiming worker.
 * @param {number} [leaseDurationMs=30000] - Lease duration in milliseconds.
 * @returns {Promise<Object|null>} The claimed job, or null when no ready job is available.
 */
const claimNextJob = async (
    workerId = null,
    leaseDurationMs = DEFAULT_LEASE_DURATION_MS
) => {
    const jobs = await prisma.$queryRaw`
        WITH next_job AS (
            SELECT id
            FROM "Job"
            WHERE status = 'PENDING'::"JobStatus"
              AND "nextRunAt" <= (NOW() AT TIME ZONE 'UTC')
            ORDER BY priority DESC, "createdAt" ASC
            LIMIT 1
            FOR UPDATE SKIP LOCKED
        )
        UPDATE "Job" j
        SET
            status = 'PROCESSING'::"JobStatus",
            "workerId" = ${workerId},
            "lockedAt" = (NOW() AT TIME ZONE 'UTC'),
            "leaseExpiresAt" = (NOW() AT TIME ZONE 'UTC') + (${Number(leaseDurationMs)} * INTERVAL '1 millisecond'),
            "leaseVersion" = j."leaseVersion" + 1,
            attempts = j.attempts + 1,
            "totalAttempts" = j."totalAttempts" + 1,
            "updatedAt" = (NOW() AT TIME ZONE 'UTC')
        FROM next_job
        WHERE j.id = next_job.id
        RETURNING j.*;
    `;

    return jobs[0] || null;
};

/**
 * Renews an active job lease only if owned by the same worker and leaseVersion.
 *
 * @param {string} jobId - Job ID.
 * @param {string} workerId - Claiming worker ID.
 * @param {number} leaseVersion - Fencing token from claim time.
 * @param {number} [leaseDurationMs=30000] - New lease duration in milliseconds.
 * @returns {Promise<boolean>} True if renewed, false if lease was lost.
 */
const renewJobLease = async (
    jobId,
    workerId,
    leaseVersion,
    leaseDurationMs = DEFAULT_LEASE_DURATION_MS
) => {
    const updatedCount = await prisma.$executeRaw`
        UPDATE "Job"
        SET
            "leaseExpiresAt" = (NOW() AT TIME ZONE 'UTC') + (${Number(leaseDurationMs)} * INTERVAL '1 millisecond'),
            "updatedAt" = (NOW() AT TIME ZONE 'UTC')
        WHERE id = ${jobId}
          AND status = 'PROCESSING'::"JobStatus"
          AND "workerId" = ${workerId}
          AND "leaseVersion" = ${Number(leaseVersion)}
    `;

    return updatedCount > 0;
};

/**
 * Fenced completion transition: marks a job COMPLETED only if lease ownership matches.
 *
 * @param {string} jobId - Job ID.
 * @param {string} workerId - Claiming worker ID.
 * @param {number} leaseVersion - Fencing token.
 * @returns {Promise<boolean>} True if completed, false if stale/lost lease.
 */
const completeJob = async (jobId, workerId, leaseVersion) => {
    const result = await prisma.job.updateMany({
        where: {
            id: jobId,
            status: "PROCESSING",
            workerId,
            leaseVersion,
        },
        data: {
            status: "COMPLETED",
            workerId: null,
            lockedAt: null,
            leaseExpiresAt: null,
        },
    });

    return result.count > 0;
};

/**
 * Fenced failure transition with full-jitter exponential backoff or Archive DLQ transition.
 *
 * @param {string} jobId - Job ID.
 * @param {string} workerId - Claiming worker ID.
 * @param {number} leaseVersion - Fencing token.
 * @param {string} errorMessage - Failure reason.
 * @returns {Promise<{updated: boolean, outcome: string, job: Object|null, deadLetterJob?: Object, delayMs?: number}>}
 */
const failJob = async (jobId, workerId, leaseVersion, errorMessage) => {
    return prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw`
            SELECT *
            FROM "Job"
            WHERE id = ${jobId}
            FOR UPDATE
        `;
        const job = rows[0];

        if (
            !job ||
            job.status !== "PROCESSING" ||
            job.workerId !== workerId ||
            job.leaseVersion !== leaseVersion
        ) {
            return {
                updated: false,
                outcome: "STALE_LEASE",
                job: null,
            };
        }

        if (job.attempts < job.maxAttempts) {
            const delayMs = computeBackoffDelayMs(job.attempts);
            const updatedRows = await tx.$queryRaw`
                UPDATE "Job"
                SET
                    status = 'PENDING'::"JobStatus",
                    "nextRunAt" = (NOW() AT TIME ZONE 'UTC') + (${delayMs} * INTERVAL '1 millisecond'),
                    "workerId" = NULL,
                    "lockedAt" = NULL,
                    "leaseExpiresAt" = NULL,
                    "lastError" = ${errorMessage},
                    "updatedAt" = (NOW() AT TIME ZONE 'UTC')
                WHERE id = ${jobId}
                  AND status = 'PROCESSING'::"JobStatus"
                  AND "workerId" = ${workerId}
                  AND "leaseVersion" = ${leaseVersion}
                RETURNING *;
            `;

            return {
                updated: true,
                outcome: "RETRY_SCHEDULED",
                delayMs,
                job: updatedRows[0],
            };
        }

        const failedJob = await tx.job.update({
            where: { id: jobId },
            data: {
                status: "FAILED",
                workerId: null,
                lockedAt: null,
                leaseExpiresAt: null,
                lastError: errorMessage,
            },
        });

        const deadLetterJob = await tx.deadLetterJob.create({
            data: {
                originalJobId: failedJob.id,
                jobName: failedJob.jobName,
                payload: failedJob.payload,
                priority: failedJob.priority,
                attempts: failedJob.attempts,
                maxAttempts: failedJob.maxAttempts,
                failureReason: errorMessage,
            },
        });

        return {
            updated: true,
            outcome: "MOVED_TO_DLQ",
            job: failedJob,
            deadLetterJob,
        };
    });
};

/**
 * Reclaims PROCESSING jobs whose leases have expired.
 * Requeues jobs with remaining attempts or archives exhausted jobs to DLQ.
 *
 * @returns {Promise<{requeuedCount: number, dlqCount: number, reclaimedIds: string[]}>}
 */
const reclaimExpiredJobs = async () => {
    return prisma.$transaction(async (tx) => {
        const expiredJobs = await tx.$queryRaw`
            SELECT *
            FROM "Job"
            WHERE status = 'PROCESSING'::"JobStatus"
              AND "leaseExpiresAt" < (NOW() AT TIME ZONE 'UTC')
            FOR UPDATE SKIP LOCKED
        `;

        let requeuedCount = 0;
        let dlqCount = 0;
        const reclaimedIds = [];

        for (const job of expiredJobs) {
            reclaimedIds.push(job.id);

            if (job.attempts < job.maxAttempts) {
                await tx.$executeRaw`
                    UPDATE "Job"
                    SET
                        status = 'PENDING'::"JobStatus",
                        "nextRunAt" = (NOW() AT TIME ZONE 'UTC'),
                        "workerId" = NULL,
                        "lockedAt" = NULL,
                        "leaseExpiresAt" = NULL,
                        "leaseVersion" = "leaseVersion" + 1,
                        "lastError" = ${LEASE_EXPIRED_ERROR},
                        "updatedAt" = (NOW() AT TIME ZONE 'UTC')
                    WHERE id = ${job.id}
                `;
                requeuedCount += 1;
            } else {
                const failedJob = await tx.job.update({
                    where: { id: job.id },
                    data: {
                        status: "FAILED",
                        workerId: null,
                        lockedAt: null,
                        leaseExpiresAt: null,
                        leaseVersion: {
                            increment: 1,
                        },
                        lastError: LEASE_EXPIRED_ERROR,
                    },
                });

                await tx.deadLetterJob.create({
                    data: {
                        originalJobId: failedJob.id,
                        jobName: failedJob.jobName,
                        payload: failedJob.payload,
                        priority: failedJob.priority,
                        attempts: failedJob.attempts,
                        maxAttempts: failedJob.maxAttempts,
                        failureReason: LEASE_EXPIRED_ERROR,
                    },
                });

                dlqCount += 1;
            }
        }

        return {
            requeuedCount,
            dlqCount,
            reclaimedIds,
        };
    });
};

const retryFailedJob = async (id) => {
    return prisma.$transaction(async (tx) => {
        let dbNow = new Date();
        if (typeof tx.$queryRaw === "function") {
            const rows = await tx.$queryRaw`SELECT (NOW() AT TIME ZONE 'UTC') AS db_now`;
            if (rows?.[0]?.db_now) {
                dbNow = new Date(rows[0].db_now);
            }
        }

        const updated = await tx.job.updateMany({
            where: {
                id,
                status: "FAILED",
            },
            data: {
                status: "PENDING",
                attempts: 0,
                nextRunAt: dbNow,
                workerId: null,
                lockedAt: null,
                leaseExpiresAt: null,
            },
        });

        if (updated.count === 0) {
            const existing = await tx.job.findUnique({
                where: { id },
            });
            return {
                status: existing ? "INVALID_STATE" : "NOT_FOUND",
                job: existing,
            };
        }

        const retriedJob = await tx.job.findUnique({
            where: { id },
        });

        return {
            status: "RETRIED",
            job: retriedJob,
        };
    });
};

module.exports = {
    create,
    findAll,
    findById,
    updateStatus,
    claimNextJob,
    renewJobLease,
    completeJob,
    failJob,
    reclaimExpiredJobs,
    retryFailedJob,
    computeBackoffDelayMs,
};