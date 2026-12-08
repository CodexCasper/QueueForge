const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

process.env.JWT_ACCESS_SECRET = "phase6-test-access-secret";
process.env.JWT_REFRESH_SECRET = "phase6-test-refresh-secret";
process.env.JWT_ACCESS_EXPIRES_IN = "15m";
process.env.JWT_REFRESH_EXPIRES_IN = "7d";

const prisma = require("../src/config/prisma");

const loadApp = () => {
    delete require.cache[require.resolve("../src/app")];
    return require("../src/app");
};

let server;
let baseUrl;

test.before(async () => {
    server = http.createServer(loadApp());
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
});

test("GET /health returns 200 and database: connected when PostgreSQL is reachable", async () => {
    const res = await fetch(`${baseUrl}/health`);
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.deepEqual(body, {
        success: true,
        status: "ok",
        database: "connected",
    });
});

test("GET /health returns 503 when database connectivity fails", async () => {
    const originalQueryRaw = prisma.$queryRaw;
    prisma.$queryRaw = async () => {
        throw new Error("Connection refused");
    };

    try {
        const res = await fetch(`${baseUrl}/health`);
        const body = await res.json();

        assert.equal(res.status, 503);
        assert.deepEqual(body, {
            success: false,
            status: "degraded",
            database: "disconnected",
        });
    } finally {
        prisma.$queryRaw = originalQueryRaw;
    }
});
