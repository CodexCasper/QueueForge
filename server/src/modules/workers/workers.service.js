const ApiError = require("../../utils/ApiError");
const workerRepository = require("./workers.repository");

const DEFAULT_STALE_THRESHOLD_MS = 15000;

const getStaleThresholdMs = () => {
    const parsed = Number.parseInt(process.env.WORKER_STALE_THRESHOLD_MS, 10);
    return Number.isFinite(parsed) && parsed > 0
        ? parsed
        : DEFAULT_STALE_THRESHOLD_MS;
};

const withHealth = (worker, nowMs = Date.now(), thresholdMs = getStaleThresholdMs()) => {
    const lastHeartbeatMs = worker.lastHeartBeat
        ? new Date(worker.lastHeartBeat).getTime()
        : 0;
    const isHealthy =
        worker.status === "ACTIVE" && nowMs - lastHeartbeatMs <= thresholdMs;

    return {
        ...worker,
        isHealthy,
    };
};

const getAllWorkers = async ({ limit } = {}) => {
    const [workers, dbNow] = await Promise.all([
        workerRepository.findAllWorkers({ limit }),
        workerRepository.getDbNow(),
    ]);
    const nowMs = dbNow.getTime();
    const thresholdMs = getStaleThresholdMs();

    return workers.map((worker) => withHealth(worker, nowMs, thresholdMs));
};

const getWorkerById = async (id) => {
    const [worker, dbNow] = await Promise.all([
        workerRepository.findAllWorkerById(id),
        workerRepository.getDbNow(),
    ]);

    if (!worker) {
        throw new ApiError(404, "Worker not found");
    }

    return withHealth(worker, dbNow.getTime());
};

module.exports = {
    getAllWorkers,
    getWorkerById,
    withHealth,
    getStaleThresholdMs,
};