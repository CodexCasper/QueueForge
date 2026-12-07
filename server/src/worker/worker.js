
const { processJob } = require("./processor");
const jobsRepository = require("../modules/jobs/jobs.repository");
const workersRepository = require("../modules/workers/workers.repository");
const sleep = require("../utils/sleep");

const POLLING_INTERVAL = 5000;
const HEARTBEAT_INTERVAL = 5000;
const LEASE_DURATION_MS = 30000;
const LEASE_RENEWAL_INTERVAL = 10000;
const REAPER_INTERVAL = 10000;

/**
 * Starts a background worker that claims and processes queued jobs
 * using fenced leases, periodic lease renewal, and expired-lease reclamation.
 *
 * The worker completes its current job before shutting down when it
 * receives SIGINT or SIGTERM.
 *
 * @returns {Promise<void>}
 */
const startWorker = async () => {
    console.log("Starting worker...");

    const workerName = `worker-${Date.now()}-${process.pid}`;
    const worker = await workersRepository.createWorker(workerName);

    console.log(`${worker.workerName} registered...`);

    let isShuttingDown = false;
    let isReaping = false;

    const handleShutdown = (signal) => {
        console.log(`Received ${signal}. Worker shutting down...`);
        isShuttingDown = true;
    };

    const handleSigint = () => handleShutdown("SIGINT");
    const handleSigterm = () => handleShutdown("SIGTERM");

    process.on("SIGINT", handleSigint);
    process.on("SIGTERM", handleSigterm);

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
    }, HEARTBEAT_INTERVAL);

    const reaperInterval = setInterval(() => {
        runReaper();
    }, REAPER_INTERVAL);

    try {
        await runReaper();

        while (!isShuttingDown) {
            let processingJob;

            // Claiming errors are database/system errors, not job failures.
            try {
                processingJob = await jobsRepository.claimNextJob(
                    worker.id,
                    LEASE_DURATION_MS
                );
            } catch (error) {
                console.error("Failed to claim a job:", error.message);
                await sleep(POLLING_INTERVAL);
                continue;
            }

            if (!processingJob) {
                console.log("No pending jobs found.");
                await sleep(POLLING_INTERVAL);
                continue;
            }

            let leaseLost = false;
            const leaseRenewalInterval = setInterval(() => {
                jobsRepository
                    .renewJobLease(
                        processingJob.id,
                        worker.id,
                        processingJob.leaseVersion,
                        LEASE_DURATION_MS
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
            }, LEASE_RENEWAL_INTERVAL);

            // Only errors from the actual processor consume job attempts.
            let processingError = null;
            try {
                await processJob(processingJob);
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

                continue;
            }

            if (leaseLost) {
                console.warn(
                    `Skipping completion for job ${processingJob.id} after lease loss.`
                );
                continue;
            }

            // Completion update is deliberately outside the processor catch.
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
        }
    } finally {
        console.log("Cleaning up worker...");

        clearInterval(heartbeatInterval);
        clearInterval(reaperInterval);

        process.off("SIGINT", handleSigint);
        process.off("SIGTERM", handleSigterm);

        try {
            await workersRepository.markInactive(worker.id);
            console.log("Worker marked as inactive.");
        } catch (error) {
            console.error("Failed to mark worker inactive:", error.message);
        }
    }

    console.log("Worker stopped.");
};

module.exports = {
    startWorker,
};
