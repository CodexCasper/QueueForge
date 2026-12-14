
const prisma = require("../config/prisma");
const { processJob } = require("./processor");
const jobsRepository = require("../modules/jobs/jobs.repository");
const workersRepository = require("../modules/workers/workers.repository");
const sleep = require("../utils/sleep");
const { createLogger } = require("../utils/logger");
const telemetry = require("../utils/telemetry");

const logger = createLogger("worker");

const DEFAULT_CONCURRENCY = 1;
const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 50;
const DEFAULT_POLL_INTERVAL_MS = 2000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 5000;
const DEFAULT_LEASE_DURATION_MS = 30000;
const DEFAULT_LEASE_RENEWAL_INTERVAL_MS = 5000;
const DEFAULT_REAPER_INTERVAL_MS = 10000;
const DEFAULT_JOB_EXECUTION_TIMEOUT_MS = 30000;
const MIN_JOB_TIMEOUT_MS = 100;
const DEFAULT_MAX_JOB_TIMEOUT_MS = 60000;

const parsePositiveInt = (value, fallback) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const clampConcurrency = (value) => {
    const parsed = parsePositiveInt(value, DEFAULT_CONCURRENCY);
    return Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, parsed));
};

const getWorkerConfig = (overrides = {}) => ({
    concurrency: clampConcurrency(
        overrides.concurrency ?? process.env.WORKER_CONCURRENCY
    ),
    pollIntervalMs: parsePositiveInt(
        overrides.pollIntervalMs ?? process.env.WORKER_POLL_INTERVAL_MS,
        DEFAULT_POLL_INTERVAL_MS
    ),
    heartbeatIntervalMs: parsePositiveInt(
        overrides.heartbeatIntervalMs ?? process.env.WORKER_HEARTBEAT_INTERVAL_MS,
        DEFAULT_HEARTBEAT_INTERVAL_MS
    ),
    leaseDurationMs: parsePositiveInt(
        overrides.leaseDurationMs ?? process.env.JOB_LEASE_DURATION_MS,
        DEFAULT_LEASE_DURATION_MS
    ),
    leaseRenewalIntervalMs: parsePositiveInt(
        overrides.leaseRenewalIntervalMs ??
            process.env.LEASE_RENEWAL_INTERVAL_MS,
        DEFAULT_LEASE_RENEWAL_INTERVAL_MS
    ),
    reaperIntervalMs: parsePositiveInt(
        overrides.reaperIntervalMs ?? process.env.REAPER_INTERVAL_MS,
        DEFAULT_REAPER_INTERVAL_MS
    ),
    jobTimeoutMs: parsePositiveInt(
        overrides.jobTimeoutMs ?? process.env.JOB_EXECUTION_TIMEOUT_MS,
        DEFAULT_JOB_EXECUTION_TIMEOUT_MS
    ),
});

const resolveJobTimeoutMs = (job, defaultTimeoutMs) => {
    const maxTimeoutMs = parsePositiveInt(
        process.env.MAX_JOB_TIMEOUT_MS,
        DEFAULT_MAX_JOB_TIMEOUT_MS
    );
    const override = job?.payload?.timeoutMs;
    if (Number.isInteger(override) && override > 0) {
        return Math.min(maxTimeoutMs, Math.max(MIN_JOB_TIMEOUT_MS, override));
    }
    return defaultTimeoutMs;
};

/**
 * Races job execution against a cancellable timeout timer.
 * Always clears the timeout timer in `finally` to prevent dangling timers.
 *
 * @param {Object} job - Claimed job record.
 * @param {Function} processorFn - Job processor function.
 * @param {number} defaultTimeoutMs - Default timeout in milliseconds.
 * @returns {Promise<void>}
 */
const executeWithTimeout = async (
    job,
    processorFn = processJob,
    defaultTimeoutMs = DEFAULT_JOB_EXECUTION_TIMEOUT_MS
) => {
    const timeoutMs = resolveJobTimeoutMs(job, defaultTimeoutMs);
    const abortController = new AbortController();
    let timeoutId;

    const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
            abortController.abort();
            reject(new Error(`Job execution timed out after ${timeoutMs}ms`));
        }, timeoutMs);
    });

    try {
        return await Promise.race([
            Promise.resolve().then(() =>
                processorFn(job, { signal: abortController.signal })
            ),
            timeoutPromise,
        ]);
    } finally {
        clearTimeout(timeoutId);
    }
};

/**
 * Starts a background worker with configurable concurrency, fenced leases,
 * per-job execution timeouts, expired-lease reclamation, and graceful shutdown.
 *
 * @param {Object} [options] - Optional configuration overrides (useful for tests).
 * @returns {Promise<void>}
 */
const startWorker = async (options = {}) => {
    const config = getWorkerConfig(options);
    const processorFn = options.processorFn || processJob;
    const registerSignals = options.registerSignals !== false;
    const disconnectOnStop = options.disconnectOnStop !== false;

    logger.info("worker_starting", "Starting worker", {
        concurrency: config.concurrency,
        pollIntervalMs: config.pollIntervalMs,
        leaseDurationMs: config.leaseDurationMs,
        jobTimeoutMs: config.jobTimeoutMs,
    });

    const workerName =
        options.workerName || `worker-${Date.now()}-${process.pid}`;
    const worker = await workersRepository.createWorker(workerName);

    logger.info("worker_registered", "Worker registered", {
        workerId: worker.id,
        workerName: worker.workerName,
    });

    const shutdownController = new AbortController();
    let isShuttingDown = false;
    let isReaping = false;

    const handleShutdown = (signal) => {
        if (isShuttingDown) {
            return;
        }
        logger.info("worker_shutdown", `Received ${signal}. Worker shutting down`, {
            workerId: worker.id,
            signal,
        });
        isShuttingDown = true;
        shutdownController.abort();
    };

    const handleSigint = () => handleShutdown("SIGINT");
    const handleSigterm = () => handleShutdown("SIGTERM");
    const handleExternalAbort = () => handleShutdown("ABORT");

    if (registerSignals) {
        process.on("SIGINT", handleSigint);
        process.on("SIGTERM", handleSigterm);
    }

    if (options.shutdownSignal) {
        if (options.shutdownSignal.aborted) {
            handleExternalAbort();
        } else {
            options.shutdownSignal.addEventListener("abort", handleExternalAbort, {
                once: true,
            });
        }
    }

    if (typeof options.onReady === "function") {
        options.onReady({
            worker,
            shutdown: () => handleShutdown("MANUAL"),
        });
    }

    const runReaper = async () => {
        if (isReaping || isShuttingDown) {
            return;
        }
        isReaping = true;
        try {
            const { requeuedCount, dlqCount } =
                await jobsRepository.reclaimExpiredJobs();
            if (requeuedCount > 0 || dlqCount > 0) {
                logger.warn("lease_reclaimed", "Reclaimed expired job leases", {
                    workerId: worker.id,
                    reclaimedCount: requeuedCount,
                    dlqArchivedCount: dlqCount,
                });
            }
        } catch (error) {
            logger.error("reaper_failed", "Expired lease reaper failed", {
                workerId: worker.id,
                error: error.message,
            });
        } finally {
            isReaping = false;
        }
    };

    const heartbeatInterval = setInterval(() => {
        workersRepository.updateHeartbeat(worker.id).catch((error) => {
            logger.error("worker_heartbeat_failed", "Worker heartbeat failed", {
                workerId: worker.id,
                error: error.message,
            });
        });
    }, config.heartbeatIntervalMs);

    const reaperInterval = setInterval(() => {
        runReaper();
    }, config.reaperIntervalMs);

    const processSingleJob = async (processingJob) => {
        const readyAt = processingJob.nextRunAt || processingJob.createdAt;
        const queueWaitMs = readyAt
            ? Math.max(0, Date.now() - new Date(readyAt).getTime())
            : 0;
        telemetry.recordQueueWait(queueWaitMs);

        logger.info("job_claimed", "Claimed job for processing", {
            jobId: processingJob.id,
            jobName: processingJob.jobName,
            workerId: worker.id,
            attempt: processingJob.attempts,
            totalAttempts: processingJob.totalAttempts,
            leaseVersion: processingJob.leaseVersion,
            queueWaitMs,
        });

        let leaseLost = false;
        const leaseRenewalInterval = setInterval(() => {
            jobsRepository
                .renewJobLease(
                    processingJob.id,
                    worker.id,
                    processingJob.leaseVersion,
                    config.leaseDurationMs
                )
                .then((renewed) => {
                    if (!renewed) {
                        leaseLost = true;
                        logger.warn("lease_lost", "Lost lease while processing job", {
                            jobId: processingJob.id,
                            workerId: worker.id,
                            leaseVersion: processingJob.leaseVersion,
                        });
                    }
                })
                .catch((error) => {
                    logger.error("lease_renewal_failed", "Failed to renew job lease", {
                        jobId: processingJob.id,
                        workerId: worker.id,
                        error: error.message,
                    });
                });
        }, config.leaseRenewalIntervalMs);

        const timeoutMs = resolveJobTimeoutMs(processingJob, config.jobTimeoutMs);
        logger.info("job_started", "Started job execution", {
            jobId: processingJob.id,
            jobName: processingJob.jobName,
            workerId: worker.id,
            timeoutMs,
        });

        const execStartMs = Date.now();
        let processingError = null;
        try {
            await executeWithTimeout(
                processingJob,
                processorFn,
                config.jobTimeoutMs
            );
        } catch (err) {
            processingError = err;
        } finally {
            clearInterval(leaseRenewalInterval);
        }
        const durationMs = Math.max(0, Date.now() - execStartMs);
        telemetry.recordExecutionDuration(durationMs);

        if (processingError) {
            logger.error("job_failed", "Job execution failed", {
                jobId: processingJob.id,
                jobName: processingJob.jobName,
                workerId: worker.id,
                attempt: processingJob.attempts,
                error: processingError.message,
                durationMs,
            });

            try {
                const failResult = await jobsRepository.failJob(
                    processingJob.id,
                    worker.id,
                    processingJob.leaseVersion,
                    processingError.message
                );

                if (failResult.outcome === "RETRY_SCHEDULED") {
                    logger.warn("job_retried", "Job scheduled for retry", {
                        jobId: processingJob.id,
                        workerId: worker.id,
                        nextRunAt: failResult.job?.nextRunAt,
                        delayMs: failResult.delayMs,
                    });
                } else if (failResult.outcome === "MOVED_TO_DLQ") {
                    logger.error("job_moved_to_dlq", "Job moved to DLQ after exhausting retries", {
                        jobId: processingJob.id,
                        workerId: worker.id,
                        totalAttempts:
                            failResult.job?.totalAttempts ??
                            processingJob.totalAttempts,
                        reason: processingError.message,
                    });
                } else {
                    logger.warn("failure_fenced", "Skipped failure update because lease was lost", {
                        jobId: processingJob.id,
                        workerId: worker.id,
                        leaseVersion: processingJob.leaseVersion,
                    });
                }
            } catch (persistenceError) {
                logger.error("failure_persistence_error", "Failed to save job failure state", {
                    jobId: processingJob.id,
                    workerId: worker.id,
                    error: persistenceError.message,
                });
            }

            return;
        }

        if (leaseLost) {
            logger.warn("completion_skipped_lease_lost", "Skipping completion after lease loss", {
                jobId: processingJob.id,
                workerId: worker.id,
            });
            return;
        }

        try {
            const completed = await jobsRepository.completeJob(
                processingJob.id,
                worker.id,
                processingJob.leaseVersion
            );

            if (completed) {
                logger.info("job_completed", "Job completed successfully", {
                    jobId: processingJob.id,
                    jobName: processingJob.jobName,
                    workerId: worker.id,
                    durationMs,
                });
            } else {
                logger.warn("completion_fenced", "Completion fenced out due to stale lease", {
                    jobId: processingJob.id,
                    workerId: worker.id,
                    leaseVersion: processingJob.leaseVersion,
                });
            }
        } catch (error) {
            logger.error("completion_update_failed", "Job processed, but completion status update failed", {
                jobId: processingJob.id,
                workerId: worker.id,
                error: error.message,
            });
        }
    };

    const runSlot = async () => {
        while (!isShuttingDown) {
            let processingJob;

            try {
                processingJob = await jobsRepository.claimNextJob(
                    worker.id,
                    config.leaseDurationMs
                );
            } catch (error) {
                logger.error("claim_error", "Failed to claim next job", {
                    workerId: worker.id,
                    error: error.message,
                });
                await sleep(config.pollIntervalMs, shutdownController.signal);
                continue;
            }

            if (!processingJob) {
                await sleep(config.pollIntervalMs, shutdownController.signal);
                continue;
            }

            await processSingleJob(processingJob);
        }
    };

    try {
        await runReaper();

        const slotPromises = Array.from(
            { length: config.concurrency },
            () => runSlot()
        );
        await Promise.allSettled(slotPromises);
    } finally {
        logger.info("worker_cleanup", "Cleaning up worker", {
            workerId: worker.id,
        });

        clearInterval(heartbeatInterval);
        clearInterval(reaperInterval);

        if (registerSignals) {
            process.off("SIGINT", handleSigint);
            process.off("SIGTERM", handleSigterm);
        }

        if (options.shutdownSignal) {
            options.shutdownSignal.removeEventListener(
                "abort",
                handleExternalAbort
            );
        }

        try {
            await workersRepository.markInactive(worker.id);
            logger.info("worker_inactive", "Worker marked as inactive", {
                workerId: worker.id,
            });
        } catch (error) {
            logger.error("worker_inactive_failed", "Failed to mark worker inactive", {
                workerId: worker.id,
                error: error.message,
            });
        }

        if (disconnectOnStop) {
            try {
                await prisma.$disconnect();
            } catch (error) {
                logger.error("prisma_disconnect_error", "Failed to disconnect Prisma", {
                    workerId: worker.id,
                    error: error.message,
                });
            }
        }
    }

    logger.info("worker_stopped", "Worker stopped", {
        workerId: worker.id,
    });
};

module.exports = {
    startWorker,
    executeWithTimeout,
    getWorkerConfig,
    resolveJobTimeoutMs,
};
