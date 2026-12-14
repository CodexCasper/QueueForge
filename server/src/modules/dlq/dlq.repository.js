
const prisma = require("../../config/prisma");

/**
 * Archives an exhausted job into the Dead Letter Queue without deleting the Job row.
 *
 * Both operations run inside one database transaction:
 * 1. Mark the original Job as FAILED and clear lock fields.
 * 2. Create the DLQ archive snapshot linked to originalJobId.
 *
 * @param {Object} job - The exhausted job.
 * @param {string} failureReason - Reason for the final failure.
 * @returns {Promise<Object>} The created DLQ record.
 */
const moveJobToDLQ = async (job, failureReason) => {
    return prisma.$transaction(async (tx) => {
        await tx.job.update({
            where: {
                id: job.id,
            },
            data: {
                status: "FAILED",
                workerId: null,
                lockedAt: null,
                leaseExpiresAt: null,
                lastError: failureReason,
            },
        });

        const deadLetterJob = await tx.deadLetterJob.create({
            data: {
                originalJobId: job.id,
                jobName: job.jobName,
                payload: job.payload,
                priority: job.priority,
                attempts: job.attempts,
                maxAttempts: job.maxAttempts,
                failureReason,
            },
        });

        return deadLetterJob;
    });
};

/**
 * Retrieves all jobs stored in the Dead Letter Queue.
 *
 * @returns {Promise<Object[]>} DLQ records, newest failures first.
 */
const findAll = async ({ limit = 100 } = {}) => {
    return prisma.deadLetterJob.findMany({
        orderBy: {
            failedAt: "desc",
        },
        take: limit,
    });
};

/**
 * Finds a DLQ record by its unique ID.
 *
 * @param {string} id - DLQ record ID.
 * @returns {Promise<Object|null>} DLQ record or null.
 */
const findById = async (id) => {
    return prisma.deadLetterJob.findUnique({
        where: {
            id,
        },
    });
};

/**
 * Permanently deletes a DLQ record.
 *
 * @param {string} id - DLQ record ID.
 * @returns {Promise<Object>} Deleted DLQ record.
 */
const deleteDLQJob = async (id) => {
    return prisma.deadLetterJob.delete({
        where: {
            id,
        },
    });
};

/**
 * Replays an archived DLQ job by resetting its linked original Job to PENDING
 * and marking replayedAt on the DeadLetterJob record without deleting it.
 *
 * @param {string} dlqId - DeadLetterJob ID.
 * @returns {Promise<{status: "NOT_FOUND"|"ALREADY_REPLAYED"|"REPLAYED", job?: Object, deadLetterJob?: Object}>}
 */
const replayDLQJob = async (dlqId) => {
    return prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw`
            SELECT *
            FROM "DeadLetterJob"
            WHERE id = ${dlqId}
            FOR UPDATE
        `;
        const deadLetterJob = rows[0];

        if (!deadLetterJob) {
            return { status: "NOT_FOUND" };
        }

        if (deadLetterJob.replayedAt !== null) {
            return {
                status: "ALREADY_REPLAYED",
                deadLetterJob,
            };
        }

        const updatedJobs = await tx.$queryRaw`
            UPDATE "Job"
            SET
                status = 'PENDING'::"JobStatus",
                attempts = 0,
                "nextRunAt" = (NOW() AT TIME ZONE 'UTC'),
                "workerId" = NULL,
                "lockedAt" = NULL,
                "leaseExpiresAt" = NULL,
                "updatedAt" = (NOW() AT TIME ZONE 'UTC')
            WHERE id = ${deadLetterJob.originalJobId}
            RETURNING *;
        `;

        const updatedDlqs = await tx.$queryRaw`
            UPDATE "DeadLetterJob"
            SET "replayedAt" = (NOW() AT TIME ZONE 'UTC')
            WHERE id = ${dlqId}
            RETURNING *;
        `;

        return {
            status: "REPLAYED",
            job: updatedJobs[0],
            deadLetterJob: updatedDlqs[0],
        };
    });
};

module.exports = {
    moveJobToDLQ,
    findAll,
    findById,
    deleteDLQJob,
    replayDLQJob,
    replayJob: replayDLQJob,
};
