require("dotenv").config();

const http = require("node:http");
const { validateServerEnv } = require("../config/env");

validateServerEnv({ requireJwt: false, requireDb: true });

const prisma = require("../config/prisma");
const { startWorker } = require("./worker");
const { createLogger } = require("../utils/logger");

const logger = createLogger("worker");

const parseHealthPort = (rawPort) => {
    if (rawPort === undefined || String(rawPort).trim() === "") {
        return null;
    }
    const parsed = Number.parseInt(String(rawPort).trim(), 10);
    if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
        throw new Error(`Invalid PORT for worker health server: "${rawPort}"`);
    }
    return parsed;
};

const startHealthServer = (port, shutdownController) =>
    new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const pathOnly = (req.url || "/").split("?")[0];
            if (req.method === "GET" && (pathOnly === "/" || pathOnly === "/health")) {
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ status: "ok", service: "worker" }));
                return;
            }
            res.writeHead(404, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ status: "not_found" }));
        });

        const onStartupError = (err) => {
            reject(err);
        };

        server.once("error", onStartupError);
        server.listen(port, "0.0.0.0", () => {
            server.off("error", onStartupError);
            server.on("error", (err) => {
                logger.error("worker_health_server_error", "Worker health server error", {
                    error: err.message,
                });
                shutdownController.abort();
            });
            logger.info(
                "worker_health_server_started",
                `Worker health endpoint listening on http://0.0.0.0:${port}`,
                { port }
            );
            resolve(server);
        });
    });

const closeHealthServer = async (healthServer) => {
    if (!healthServer) {
        return;
    }
    await new Promise((resolve) => {
        healthServer.close((err) => {
            if (err) {
                logger.error(
                    "worker_health_server_close_error",
                    "Failed to close worker health server",
                    { error: err.message }
                );
            }
            resolve();
        });
        healthServer.closeIdleConnections?.();
    });
};

const run = async () => {
    const healthPort = parseHealthPort(process.env.PORT);
    const shutdownController = new AbortController();
    let healthServer = null;

    const handleSignal = (signal) => {
        if (!shutdownController.signal.aborted) {
            logger.info("worker_signal", `Received ${signal}. Stopping worker...`, {
                signal,
            });
            shutdownController.abort();
        }
    };
    const onSigint = () => handleSignal("SIGINT");
    const onSigterm = () => handleSignal("SIGTERM");

    process.on("SIGINT", onSigint);
    process.on("SIGTERM", onSigterm);

    try {
        if (healthPort !== null) {
            healthServer = await startHealthServer(healthPort, shutdownController);
        }

        await startWorker({
            registerSignals: false,
            shutdownSignal: shutdownController.signal,
        });
    } finally {
        process.off("SIGINT", onSigint);
        process.off("SIGTERM", onSigterm);
        await closeHealthServer(healthServer);
    }
};

run()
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
