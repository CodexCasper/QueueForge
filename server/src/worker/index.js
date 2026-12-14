require("dotenv").config();

const { validateServerEnv } = require("../config/env");

validateServerEnv({ requireJwt: false, requireDb: true });

const prisma = require("../config/prisma");
const { startWorker } = require("./worker");
const { createLogger } = require("../utils/logger");

const logger = createLogger("worker");

startWorker()
    .then(() => {
        process.exit(0);
    })
    .catch(async (error) => {
        logger.error("worker_fatal_error", "Worker process exited with fatal error", {
            error: error.message,
            stack: error.stack,
        });
        try {
            await prisma.$disconnect();
        } catch {
            // Ignore cleanup failure during fatal exit.
        }
        process.exit(1);
    });
