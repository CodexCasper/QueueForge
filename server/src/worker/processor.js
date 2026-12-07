const sleep = require("../utils/sleep");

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
const processJob = async (job, { signal } = {}) => {
    console.log(`Processing: ${job.jobName} (ID: ${job.id})... `);

    const payload = job.payload ?? {};
    const delayMs =
        Number.isInteger(payload.delayMs) && payload.delayMs >= 0
            ? payload.delayMs
            : 3000;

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

    console.log(`Job Finished: ${job.jobName} (Id: ${job.id})`);
};

module.exports = {
    processJob,
};