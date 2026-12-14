const sleep = require("../utils/sleep");
const { createLogger } = require("../utils/logger");

const logger = createLogger("worker");

/**
 * Simulates execution of a background job.
 *
 * Supports:
 * - payload.delayMs (non-negative integer, defaults to 3000ms)
 * - payload.simulateFailure === true to force failure
 * - payload.failUntilAttempt (integer) to fail until attempt count reaches threshold
 *
 * @param {Object} job - The claimed job.
 * @param {Object} [options]
 * @param {AbortSignal} [options.signal] - Optional abort signal for timeout cancellation.
 * @returns {Promise<void>}
 */
const DEFAULT_DELAY_MS = 3000;
const DEFAULT_MAX_JOB_DELAY_MS = 10000;

const getMaxDelayMs = () => {
    const parsed = Number.parseInt(process.env.MAX_JOB_DELAY_MS, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_JOB_DELAY_MS;
};

const processJob = async (job, { signal } = {}) => {
    logger.debug("job_processing", `Processing ${job.jobName}`, {
        jobId: job.id,
        jobName: job.jobName,
    });

    const payload = job.payload ?? {};
    const maxDelayMs = getMaxDelayMs();
    const delayMs =
        Number.isInteger(payload.delayMs) && payload.delayMs >= 0
            ? Math.min(maxDelayMs, payload.delayMs)
            : Math.min(maxDelayMs, DEFAULT_DELAY_MS);

    await sleep(delayMs, signal);

    if (signal?.aborted) {
        throw new Error("Job execution aborted");
    }

    // Deliberately fail jobs when testing retry behaviour
    if (payload.simulateFailure === true) {
        throw new Error("simulated job failure for retry testing");
    }

    // Scenario 2: The job fails a specified number of times,
    // then succeeds on a later execution.
    if (
        Number.isInteger(payload.failUntilAttempt) &&
        payload.failUntilAttempt > job.attempts
    ) {
        throw new Error(
            `Simulated temporary failure. Previous failures: ${job.attempts}`
        );
    }

    logger.debug("job_finished", `Finished ${job.jobName}`, {
        jobId: job.id,
        jobName: job.jobName,
    });
};

module.exports = {
    processJob,
};