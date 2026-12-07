require("dotenv").config();

const prisma = require("../config/prisma");
const { startWorker } = require("./worker");

startWorker()
    .then(() => {
        process.exit(0);
    })
    .catch(async (error) => {
        console.error("Worker process exited with fatal error:", error);
        try {
            await prisma.$disconnect();
        } catch {
            // Ignore cleanup failure during fatal exit.
        }
        process.exit(1);
    });
