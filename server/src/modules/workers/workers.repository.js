
const prisma = require("../../config/prisma");

/**
 * Registers a new worker in the database.
 *
 * @param {string} workerName - Unique display name for the worker.
 * @returns {Promise<Object>} Created worker record.
 */
const createWorker = async (workerName) => {
    return prisma.worker.create({
        data: {
            workerName,
        },
    });
};

/**
 * Updates the worker's last heartbeat timestamp.
 *
 * @param {string} workerId - ID of the worker.
 * @returns {Promise<Object>} Updated worker record.
 */
const updateHeartbeat = async (workerId) => {
    return prisma.worker.update({
        where: { id: workerId },
        data: {
            lastHeartBeat: new Date(),
        },
    });
};

/**
 * Marks a worker as inactive.
 *
 * @param {string} workerId - ID of the worker.
 * @returns {Promise<Object>} Updated worker record.
 */
const markInactive = async (workerId) => {
    return prisma.worker.update({
        where: { id: workerId },
        data: {
            status: "INACTIVE",
        },
    });
};

/**
 * Retrieves all workers, newest first.
 *
 * @returns {Promise<Array<Object>>} Worker records.
 */
const findAllWorkers = async () => {
    return prisma.worker.findMany({
        orderBy: {
            createdAt: "desc",
        },
    });
};

/**
 * Retrieves a worker by ID.
 *
 * @param {string} id - Worker ID.
 * @returns {Promise<Object|null>} Worker record or null.
 */
const findAllWorkerById = async (id) => {
    return prisma.worker.findUnique({
        where: { id },
    });
};

module.exports = {
    createWorker,
    updateHeartbeat,
    markInactive,
    findAllWorkerById,
    findAllWorkers,
};
