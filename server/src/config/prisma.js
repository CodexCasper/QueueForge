const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const { getDbPoolMax } = require("./env");

// Pass PoolConfig directly to PrismaPg so prisma.$disconnect() owns and closes the pool cleanly.
const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    max: getDbPoolMax(),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
});

const prisma = new PrismaClient({
    adapter,
});

module.exports = prisma;
