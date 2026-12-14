require("dotenv").config();

const { validateServerEnv } = require("./config/env");

validateServerEnv({ requireJwt: true, requireDb: true });

const app = require("./app");
const prisma = require("./config/prisma");
const { createLogger } = require("./utils/logger");

const logger = createLogger("api");

const PORT = process.env.PORT || 5000;
const SHUTDOWN_TIMEOUT_MS = 10000;

const server = app.listen(PORT, () => {
    logger.info("server_started", `Server is running on http://localhost:${PORT}`, {
        port: Number(PORT),
    });
});

let isShuttingDown = false;

const shutdown = (signal) => {
    if (isShuttingDown) {
        return;
    }
    isShuttingDown = true;
    logger.info("server_shutdown", `Received ${signal}. Closing HTTP server...`, {
        signal,
    });

    const forceTimer = setTimeout(() => {
        logger.error("server_shutdown_forced", "Forced HTTP server shutdown after timeout.");
        process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    server.close(async (err) => {
        if (err) {
            logger.error("server_shutdown_error", "Error closing HTTP server", {
                error: err.message,
            });
        }

        try {
            await prisma.$disconnect();
        } catch (dbErr) {
            logger.error("prisma_disconnect_error", "Error disconnecting Prisma", {
                error: dbErr.message,
            });
        } finally {
            clearTimeout(forceTimer);
            process.exit(err ? 1 : 0);
        }
    });
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));