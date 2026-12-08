const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

process.env.JWT_ACCESS_SECRET = "phase8-docs-access-secret";
process.env.JWT_REFRESH_SECRET = "phase8-docs-refresh-secret";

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

test("GET /openapi.yaml and /api/docs/openapi.yaml serve the OpenAPI 3.0.3 spec", async () => {
    for (const endpoint of ["/openapi.yaml", "/api/docs/openapi.yaml"]) {
        const res = await fetch(`${baseUrl}${endpoint}`);
        const text = await res.text();

        assert.equal(res.status, 200);
        assert.match(res.headers.get("content-type"), /text\/yaml/);
        assert.match(text, /^openapi:\s*3\.0\.3/m);
        for (const apiPath of [
            "/api/auth/login:",
            "/api/jobs:",
            "/api/jobs/{id}/retry:",
            "/api/workers:",
            "/api/dlq/{id}/replay:",
            "/api/metrics:",
            "/metrics:",
            "/health:",
        ]) {
            assert.ok(text.includes(apiPath), `OpenAPI missing ${apiPath}`);
        }
    }
});
