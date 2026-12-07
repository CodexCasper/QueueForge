
const prisma = require("../config/prisma");
const { processJob } = require("./processor");
const jobsRepository = require("../modules/jobs/jobs.repository");
const workersRepository = require("../modules/workers/workers.repository");
const sleep = require("../utils/sleep");

const DEFAULT_CONCURRENCY = 1;
const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 50;
const DEFAULT_POLL_INTERVAL_MS = 2000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 5000;
const DEFAULT_LEASE_DURATION_MS = 30000;
const DEFAULT_LEASE_RENEWAL_INTERVAL_MS = 5000;
const DEFAULT_REAPER_INTERVAL_MS = 10000;
const DEFAULT_JOB_EXECUTION_TIMEOUT_MS = 30000;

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
    const override = job?.payload?.timeoutMs;
    if (Number.isInteger(override) && override > 0) {
        return override;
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

    console.log(
        `Starting worker (concurrency=${config.concurrency}, poll=${config.pollIntervalMs}ms, lease=${config.leaseDurationMs}ms, timeout=${config.jobTimeoutMs}ms)...`
    );

    const workerName =
        options.workerName || `worker-${Date.now()}-${process.pid}`;
    const worker = await workersRepository.createWorker(workerName);

    console.log(`${worker.workerName} registered...`);

    const shutdownController = new AbortController();
    let isShuttingDown = false;
    let isReaping = false;

    const handleShutdown = (signal) => {
        if (isShuttingDown) {
            return;
        }
        console.log(`Received ${signal}. Worker shutting down...`);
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
                console.log(
                    `Reclaimed expired jobs — requeued: ${requeuedCount}, dlq: ${dlqCount}`
                );
            }
        } catch (error) {
            console.error("Expired lease reaper failed:", error.message);
        } finally {
            isReaping = false;
        }
    };

    const heartbeatInterval = setInterval(() => {
        workersRepository.updateHeartbeat(worker.id).catch((error) => {
            console.error("Worker heartbeat failed:", error.message);
        });
    }, config.heartbeatIntervalMs);

    const reaperInterval = setInterval(() => {
        runReaper();
    }, config.reaperIntervalMs);

    const processSingleJob = async (processingJob) => {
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
                        console.warn(
                            `Lost lease while processing job ${processingJob.id}`
                        );
                    }
                })
                .catch((error) => {
                    console.error(
                        "Failed to renew job lease:",
                        error.message
                    );
                });
        }, config.leaseRenewalIntervalMs);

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

        if (processingError) {
            console.error(
                "Job processing failed:",
                processingError.message
            );

            try {
                const failResult = await jobsRepository.failJob(
                    processingJob.id,
                    worker.id,
                    processingJob.leaseVersion,
                    processingError.message
                );

                if (failResult.outcome === "RETRY_SCHEDULED") {
                    console.log(
                        `Job scheduled for retry in ${failResult.delayMs}ms.`
                    );
                } else if (failResult.outcome === "MOVED_TO_DLQ") {
                    console.log("Job archived to DLQ.");
                } else {
                    console.warn(
                        "Skipped failure update because lease was lost."
                    );
                }
            } catch (persistenceError) {
                console.error(
                    "Failed to save job failure state:",
                    persistenceError.message
                );
            }

            return;
        }

        if (leaseLost) {
            console.warn(
                `Skipping completion for job ${processingJob.id} after lease loss.`
            );
            return;
        }

        try {
            const completed = await jobsRepository.completeJob(
                processingJob.id,
                worker.id,
                processingJob.leaseVersion
            );

            if (completed) {
                console.log("Job completed.");
            } else {
                console.warn(
                    `Completion fenced out for job ${processingJob.id} (stale lease).`
                );
            }
        } catch (error) {
            console.error(
                "Job processed, but completion status update failed:",
                error.message
            );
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
                console.error("Failed to claim a job:", error.message);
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
        console.log("Cleaning up worker...");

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
            console.log("Worker marked as inactive.");
        } catch (error) {
            console.error("Failed to mark worker inactive:", error.message);
        }

        if (disconnectOnStop) {
            try {
                await prisma.$disconnect();
            } catch (error) {
                console.error("Failed to disconnect Prisma:", error.message);
            }
        }
    }

    console.log("Worker stopped.");
};

module.exports = {
    startWorker,
    executeWithTimeout,
    getWorkerConfig,
    resolveJobTimeoutMs,
};
