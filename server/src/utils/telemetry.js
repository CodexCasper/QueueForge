const state = {
    executionCount: 0,
    executionSumMs: 0,
    queueWaitCount: 0,
    queueWaitSumMs: 0,
};

const round2 = (value) => Math.round(value * 100) / 100;

const recordExecutionDuration = (durationMs) => {
    if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0) {
        state.executionCount += 1;
        state.executionSumMs += durationMs;
    }
};

const recordQueueWait = (waitMs) => {
    if (typeof waitMs === "number" && Number.isFinite(waitMs) && waitMs >= 0) {
        state.queueWaitCount += 1;
        state.queueWaitSumMs += waitMs;
    }
};

const getTelemetry = () => ({
    avgExecutionDurationMs:
        state.executionCount > 0
            ? round2(state.executionSumMs / state.executionCount)
            : 0,
    avgQueueWaitMs:
        state.queueWaitCount > 0
            ? round2(state.queueWaitSumMs / state.queueWaitCount)
            : 0,
    sampleCounts: {
        executions: state.executionCount,
        queueWaits: state.queueWaitCount,
    },
});

const resetTelemetry = () => {
    state.executionCount = 0;
    state.executionSumMs = 0;
    state.queueWaitCount = 0;
    state.queueWaitSumMs = 0;
};

module.exports = {
    recordExecutionDuration,
    recordQueueWait,
    getTelemetry,
    resetTelemetry,
};
