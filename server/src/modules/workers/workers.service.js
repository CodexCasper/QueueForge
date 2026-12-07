const ApiError = require("../../utils/ApiError");
const workerRepository = require("./workers.repository");

const getAllWorkers = async () => {
    return await workerRepository.findAllWorkers();
};

const getWorkerById = async (id) => {
    const worker = await workerRepository.findAllWorkerById(id);

    if (!worker) {
        throw new ApiError(404, "Worker not found");
    }

    return worker;
};

module.exports = {
    getAllWorkers,
    getWorkerById,
};