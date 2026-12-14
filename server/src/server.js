require("dotenv").config();

const { validateServerEnv } = require("./config/env");

validateServerEnv({ requireJwt: true, requireDb: true });

const app = require("./app");
const prisma = require("./config/prisma");
const { createLogger } = require("./utils/logger");

const logger = createLogger("api");

const PORT = process.env.PORT || 5000;
const SHUTDOWN_TIMEOUT_MS = 10000;
const ENABLE_EMBEDDED_WORKER = process.env.ENABLE_EMBEDDED_WORKER === "true";

let isShuttingDown = false;
let embeddedWorkerController = null;
let embeddedWorkerPromise = null;

const server = app.listen(PORT, () => {
    logger.info("server_started", `Server is running on http://localhost:${PORT}`, {
        port: Number(PORT),
        embeddedWorker: ENABLE_EMBEDDED_WORKER,
    });
});

const shutdown = async (signal) => {
    if (isShuttingDown) {
        return;
    }
    isShuttingDown = true;
    logger.info("server_shutdown", `Received ${signal}. Closing HTTP server...`, {
        signal,
        embeddedWorker: ENABLE_EMBEDDED_WORKER,
    });

    const forceTimer = setTimeout(() => {
        logger.error("server_shutdown_forced", "Forced HTTP server shutdown after timeout.");
        process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    if (embeddedWorkerController) {
        embeddedWorkerController.abort();
    }

    let exitCode = 0;

    const closeHttpServer = new Promise((resolve) => {
        server.close((err) => {
            if (err) {
                exitCode = 1;
                logger.error("server_shutdown_error", "Error closing HTTP server", {
                    error: err.message,
                });
            }
            resolve();
        });
        server.closeIdleConnections?.();
    });

    try {
        await Promise.all([
            closeHttpServer,
            embeddedWorkerPromise || Promise.resolve(),
        ]);
    } catch (workerErr) {
        exitCode = 1;
        logger.error("embedded_worker_shutdown_error", "Error stopping embedded worker", {
            error: workerErr.message,
        });
    } finally {
        try {
            await prisma.$disconnect();
        } catch (dbErr) {
            logger.error("prisma_disconnect_error", "Error disconnecting Prisma", {
                error: dbErr.message,
            });
        }
        clearTimeout(forceTimer);
        process.exit(exitCode);
    }
};

if (ENABLE_EMBEDDED_WORKER) {
    const { startWorker } = require("./worker/worker");
    embeddedWorkerController = new AbortController();
    embeddedWorkerPromise = startWorker({
        registerSignals: false,
        disconnectOnStop: false,
        shutdownSignal: embeddedWorkerController.signal,
    }).catch((err) => {
        logger.error("embedded_worker_fatal", "Embedded worker stopped unexpectedly", {
            error: err.message,
        });
        if (!isShuttingDown) {
            shutdown("WORKER_FATAL");
        }
        throw err;
    });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));