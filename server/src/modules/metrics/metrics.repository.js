const prisma = require("../../config/prisma");
const { getTelemetry } = require("../../utils/telemetry");

const DEFAULT_STALE_THRESHOLD_MS = 15000;

const getStaleThresholdMs = () => {
    const parsed = Number.parseInt(process.env.WORKER_STALE_THRESHOLD_MS, 10);
    return Number.isFinite(parsed) && parsed > 0
        ? parsed
        : DEFAULT_STALE_THRESHOLD_MS;
};

const getDbNow = async () => {
    if (typeof prisma.$queryRaw === "function") {
        const rows = await prisma.$queryRaw`SELECT (NOW() AT TIME ZONE 'UTC') AS db_now`;
        if (rows?.[0]?.db_now) {
            return new Date(rows[0].db_now);
        }
    }
    return new Date();
};

const getMetrics = async () => {
    const now = await getDbNow();
    const staleCutoff = new Date(now.getTime() - getStaleThresholdMs());

    const [
        totalJobs,
        jobsByStatus,
        readyJobs,
        delayedJobs,
        attemptAggregate,
        attemptedJobsCount,
        workerByStatus,
        healthyActiveWorkers,
        staleWorkers,
        totalDlqJobs,
        activeDlqCount,
    ] = await Promise.all([
        prisma.job.count(),
        prisma.job.groupBy({
            by: ["status"],
            _count: {
                status: true,
            },
        }),
        prisma.job.count({
            where: {
                status: "PENDING",
                nextRunAt: { lte: now },
            },
        }),
        prisma.job.count({
            where: {
                status: "PENDING",
                nextRunAt: { gt: now },
            },
        }),
        prisma.job.aggregate({
            _sum: {
                totalAttempts: true,
            },
        }),
        prisma.job.count({
            where: {
                totalAttempts: { gt: 0 },
            },
        }),
        prisma.worker.groupBy({
            by: ["status"],
            _count: {
                status: true,
            },
        }),
        prisma.worker.count({
            where: {
                status: "ACTIVE",
                lastHeartBeat: { gte: staleCutoff },
            },
        }),
        prisma.worker.count({
            where: {
                status: "ACTIVE",
                lastHeartBeat: { lt: staleCutoff },
            },
        }),
        prisma.deadLetterJob.count(),
        prisma.deadLetterJob.count({
            where: {
                replayedAt: null,
            },
        }),
    ]);

    const statusCounts = {
        pending: 0,
        processing: 0,
        completed: 0,
        failed: 0,
    };

    jobsByStatus.forEach((job) => {
        statusCounts[job.status.toLowerCase()] = job._count.status;
    });

    const workerCounts = {
        active: 0,
        inactive: 0,
    };

    workerByStatus.forEach((worker) => {
        workerCounts[worker.status.toLowerCase()] = worker._count.status;
    });

    const sumTotalAttempts = attemptAggregate?._sum?.totalAttempts || 0;
    const totalRetries = Math.max(0, sumTotalAttempts - attemptedJobsCount);
    const totalWorkers = workerCounts.active + workerCounts.inactive;
    const telemetryData = getTelemetry();

    let avgExecutionDurationMs = telemetryData.avgExecutionDurationMs;
    let avgQueueWaitMs = telemetryData.avgQueueWaitMs;

    if (typeof prisma.$queryRaw === "function") {
        const [execRows, waitRows] = await Promise.all([
            prisma.$queryRaw`
                SELECT
                    COALESCE(AVG(EXTRACT(EPOCH FROM ("updatedAt" - "lockedAt")) * 1000), 0)::float AS avg_ms,
                    COUNT(*)::int AS cnt
                FROM "Job"
                WHERE status = 'COMPLETED'::"JobStatus"
                  AND "lockedAt" IS NOT NULL
            `,
            prisma.$queryRaw`
                SELECT
                    COALESCE(AVG(EXTRACT(EPOCH FROM ("lockedAt" - "createdAt")) * 1000), 0)::float AS avg_ms,
                    COUNT(*)::int AS cnt
                FROM "Job"
                WHERE "lockedAt" IS NOT NULL
            `,
        ]);

        if ((execRows?.[0]?.cnt || 0) > 0) {
            avgExecutionDurationMs = Math.round(execRows[0].avg_ms * 100) / 100;
        }
        if ((waitRows?.[0]?.cnt || 0) > 0) {
            avgQueueWaitMs = Math.round(waitRows[0].avg_ms * 100) / 100;
        }
    }

    return {
        jobs: {
            total: totalJobs,
            ...statusCounts,
        },
        workers: workerCounts,
        dlq: {
            total: totalDlqJobs,
        },
        pendingJobs: statusCounts.pending,
        readyJobs,
        delayedJobs,
        processingJobs: statusCounts.processing,
        completedJobs: statusCounts.completed,
        failedJobs: statusCounts.failed,
        totalJobs,
        dlqCount: totalDlqJobs,
        activeDlqCount,
        totalDlqCount: totalDlqJobs,
        totalRetries,
        activeWorkers: healthyActiveWorkers,
        staleWorkers,
        inactiveWorkers: workerCounts.inactive,
        totalWorkers,
        avgExecutionDurationMs,
        avgQueueWaitMs,
    };
};

module.exports = {
    getMetrics,
};