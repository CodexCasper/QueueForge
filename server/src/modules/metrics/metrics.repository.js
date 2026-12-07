const prisma = require("../../config/prisma");

const getMetrics = async () => {
    const [totalJobs, jobsByStatus, workerByStatus, totalDlqJobs] =
        await Promise.all([
            prisma.job.count(),
            prisma.job.groupBy({
                by: ["status"],
                _count: {
                    status: true,
                },
            }),
            prisma.worker.groupBy({
                by: ["status"],
                _count: {
                    status: true,
                },
            }),
            prisma.deadLetterJob.count(),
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

    return {
        jobs: {
            total: totalJobs,
            ...statusCounts,
        },
        workers: workerCounts,
        dlq: {
            total: totalDlqJobs,
        },
    };
};

module.exports = {
    getMetrics,
};