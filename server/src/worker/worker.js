
const { processJob } = require("./processor");
const jobsRepository = require("../modules/jobs/jobs.repository");
const workersRepository = require("../modules/workers/workers.repository");
const dlqRepository = require("../modules/dlq/dlq.repository");
const sleep = require("../utils/sleep");

const POLLING_INTERVAL = 5000;
const HEARTBEAT_INTERVAL = 5000;

/**
 * Starts a background worker that claims and processes queued jobs.
 *
 * The worker completes its current job before shutting down when it
 * receives SIGINT or SIGTERM.
 *
 * @returns {Promise<void>}
 */
const startWorker = async () => {
    console.log("Starting worker...");

    const workerName = `worker-${Date.now()}`;
    const worker = await workersRepository.createWorker(workerName);

    console.log(`${worker.workerName} registered...`);

    let isShuttingDown = false;

    const handleShutdown = (signal) => {
        console.log(`Received ${signal}. Worker shutting down...`);
        isShuttingDown = true;
    };

    const handleSigint = () => handleShutdown("SIGINT");
    const handleSigterm = () => handleShutdown("SIGTERM");

    process.on("SIGINT", handleSigint);
    process.on("SIGTERM", handleSigterm);

    const heartbeatInterval = setInterval(() => {
        workersRepository.updateHeartbeat(worker.id).catch((error) => {
            console.error("Worker heartbeat failed:", error.message);
        });
    }, HEARTBEAT_INTERVAL);

    try {
        while (!isShuttingDown) {
            let processingJob;

            // Claiming errors are database/system errors, not job failures.
            try {
                processingJob = await jobsRepository.claimNextJob();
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

            // Only errors from the actual processor consume job attempts.
            try {
                await processJob(processingJob);
            } catch (processingError) {
                console.error("Job processing failed:", processingError.message);

                try {
                    const updatedJob = await jobsRepository.incrementAttempts(
                        processingJob.id
                    );

                    if (updatedJob.attempts < updatedJob.maxAttempts) {
                        await jobsRepository.updateStatus(
                            updatedJob.id,
                            "PENDING"
                        );

                        console.log("Job scheduled for retry.");
                    } else {
                        await dlqRepository.moveJobToDLQ(
                            updatedJob,
                            processingError.message
                        );

                        console.log("Job moved to DLQ.");
                    }
                } catch (persistenceError) {
                    console.error(
                        "Failed to save job failure state:",
                        persistenceError.message
                    );
                }

                continue;
            }

            // Completion update is deliberately outside the processor catch.
            try {
                await jobsRepository.updateStatus(
                    processingJob.id,
                    "COMPLETED"
                );

                console.log("Job completed.");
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
