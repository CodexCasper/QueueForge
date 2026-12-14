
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
 * Updates the worker's last heartbeat timestamp using PostgreSQL's authoritative NOW().
 *
 * @param {string} workerId - ID of the worker.
 * @returns {Promise<Object>} Updated worker record.
 */
const updateHeartbeat = async (workerId) => {
    if (typeof prisma.$queryRaw === "function") {
        const rows = await prisma.$queryRaw`
            UPDATE "worker"
            SET "lastHeartBeat" = (NOW() AT TIME ZONE 'UTC'), "updatedAt" = (NOW() AT TIME ZONE 'UTC')
            WHERE id = ${workerId}
            RETURNING *
        `;
        if (!rows[0]) {
            throw Object.assign(new Error("Worker not found"), {
                name: "PrismaClientKnownRequestError",
                code: "P2025",
            });
        }
        return rows[0];
    }

    return prisma.worker.update({
        where: { id: workerId },
        data: {
            lastHeartBeat: new Date(),
        },
    });
};

/**
 * Returns PostgreSQL's current timestamp so health/staleness checks share the DB clock.
 * @returns {Promise<Date>}
 */
const getDbNow = async () => {
    if (typeof prisma.$queryRaw === "function") {
        const rows = await prisma.$queryRaw`SELECT (NOW() AT TIME ZONE 'UTC') AS db_now`;
        if (rows?.[0]?.db_now) {
            return new Date(rows[0].db_now);
        }
    }
    return new Date();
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
const findAllWorkers = async ({ limit = 100 } = {}) => {
    return prisma.worker.findMany({
        orderBy: {
            createdAt: "desc",
        },
        take: limit,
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
    getDbNow,
};
