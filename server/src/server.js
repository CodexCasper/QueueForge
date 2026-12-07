require("dotenv").config();

const app = require("./app");
const prisma = require("./config/prisma");

const PORT = process.env.PORT || 5000;
const SHUTDOWN_TIMEOUT_MS = 10000;

const server = app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
});

let isShuttingDown = false;

const shutdown = (signal) => {
    if (isShuttingDown) {
        return;
    }
    isShuttingDown = true;
    console.log(`Received ${signal}. Closing HTTP server...`);

    const forceTimer = setTimeout(() => {
        console.error("Forced HTTP server shutdown after timeout.");
        process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    server.close(async (err) => {
        if (err) {
            console.error("Error closing HTTP server:", err.message);
        }

        try {
            await prisma.$disconnect();
        } catch (dbErr) {
            console.error("Error disconnecting Prisma:", dbErr.message);
        } finally {
            clearTimeout(forceTimer);
            process.exit(err ? 1 : 0);
        }
    });
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));