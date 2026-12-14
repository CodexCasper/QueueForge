const ApiError = require("../../utils/ApiError");
const dlqRepository = require("./dlq.repository");

const getAllFailedJobs = async ({ limit } = {}) => {
    return await dlqRepository.findAll({ limit });
};

const deleteFailedJob = async (id) => {
    const existing = await dlqRepository.findById(id);

    if (!existing) {
        throw new ApiError(404, "Dead letter job not found");
    }

    return await dlqRepository.deleteDLQJob(id);
};

const replayJob = async (id) => {
    const result = await dlqRepository.replayDLQJob(id);

    if (result.status === "NOT_FOUND") {
        throw new ApiError(404, "Dead letter job not found");
    }

    if (result.status === "ALREADY_REPLAYED") {
        throw new ApiError(409, "Dead letter job has already been replayed");
    }

    return result.job;
};

module.exports = {
    getAllFailedJobs,
    deleteFailedJob,
    replayJob,
};