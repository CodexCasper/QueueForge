const metricsRepository = require("./metrics.repository");

const getMetrics = async () => {
    return await metricsRepository.getMetrics();
};

const getPrometheusMetrics = async () => {
    const m = await metricsRepository.getMetrics();

    const lines = [
        "# HELP queueforge_jobs_total Total number of jobs by status",
        "# TYPE queueforge_jobs_total gauge",
        `queueforge_jobs_total{status="pending"} ${m.pendingJobs}`,
        `queueforge_jobs_total{status="processing"} ${m.processingJobs}`,
        `queueforge_jobs_total{status="completed"} ${m.completedJobs}`,
        `queueforge_jobs_total{status="failed"} ${m.failedJobs}`,
        "# HELP queueforge_dlq_total Total number of dead letter queue records",
        "# TYPE queueforge_dlq_total gauge",
        `queueforge_dlq_total ${m.totalDlqCount}`,
        "# HELP queueforge_dlq_active_total Total number of un-replayed dead letter queue records",
        "# TYPE queueforge_dlq_active_total gauge",
        `queueforge_dlq_active_total ${m.activeDlqCount}`,
        "# HELP queueforge_workers_total Total number of workers by health status",
        "# TYPE queueforge_workers_total gauge",
        `queueforge_workers_total{status="active"} ${m.activeWorkers}`,
        `queueforge_workers_total{status="stale"} ${m.staleWorkers}`,
        `queueforge_workers_total{status="inactive"} ${m.inactiveWorkers}`,
        "# HELP queueforge_job_duration_ms_avg Average job execution duration in milliseconds",
        "# TYPE queueforge_job_duration_ms_avg gauge",
        `queueforge_job_duration_ms_avg ${m.avgExecutionDurationMs}`,
        "# HELP queueforge_queue_wait_ms_avg Average job queue wait time in milliseconds",
        "# TYPE queueforge_queue_wait_ms_avg gauge",
        `queueforge_queue_wait_ms_avg ${m.avgQueueWaitMs}`,
    ];

    return `${lines.join("\n")}\n`;
};

module.exports = {
    getMetrics,
    getPrometheusMetrics,
};