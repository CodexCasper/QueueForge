const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const jwt = require("jsonwebtoken");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

process.env.JWT_ACCESS_SECRET = "phase5-unit-access-secret";
process.env.JWT_REFRESH_SECRET = "phase5-unit-refresh-secret";
process.env.JWT_ACCESS_EXPIRES_IN = "15m";
process.env.JWT_REFRESH_EXPIRES_IN = "7d";
process.env.CORS_ORIGIN = "http://localhost:5173";
process.env.AUTH_RATE_LIMIT_MAX = "1000";
process.env.API_RATE_LIMIT_MAX = "100000";

const prisma = require("../src/config/prisma");
const jobsRepository = require("../src/modules/jobs/jobs.repository");
const { generateAccessToken } = require("../src/config/jwt");

const BASE_DELAY_MS = 5000;
const MAX_RETRY_DELAY_MS = 900000;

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

test("exponential backoff with full jitter stays within [1, min(900000, 5000 * 2^(attempt-1))] across attempts 1..15", () => {
    for (let attempt = 1; attempt <= 15; attempt += 1) {
        const expectedCap = Math.min(
            MAX_RETRY_DELAY_MS,
            BASE_DELAY_MS * Math.pow(2, attempt - 1)
        );

        for (let sample = 0; sample < 25; sample += 1) {
            const delay = jobsRepository.computeBackoffDelayMs(attempt);
            assert.ok(Number.isInteger(delay), "delay must be an integer");
            assert.ok(
                delay >= 0 && delay <= expectedCap,
                `attempt ${attempt} delay ${delay} exceeded cap ${expectedCap}`
            );
        }
    }

    // Attempt 3 cap is 20,000ms: verify jitter produces varied non-constant delays
    const samples = Array.from({ length: 100 }, () =>
        jobsRepository.computeBackoffDelayMs(3)
    );
    assert.ok(
        new Set(samples).size > 20,
        "full jitter must produce varied delays rather than a fixed constant"
    );

    // High attempt numbers remain strictly capped at MAX_RETRY_DELAY_MS (900000ms)
    for (let i = 0; i < 50; i += 1) {
        assert.ok(
            jobsRepository.computeBackoffDelayMs(15) <= MAX_RETRY_DELAY_MS
        );
    }

    // Edge case: attempt <= 0 still returns valid positive integer within base delay
    const edgeDelay = jobsRepository.computeBackoffDelayMs(0);
    assert.ok(edgeDelay >= 1 && edgeDelay <= BASE_DELAY_MS);
});

test("protected endpoints reject malformed JSON, invalid payloads, expired/tampered JWTs, missing RBAC, and unknown IDs", async () => {
    const devToken = generateAccessToken({ id: "phase5-dev-id", role: "DEVELOPER" });
    const adminToken = generateAccessToken({ id: "phase5-admin-id", role: "ADMIN" });

    // 1. Malformed JSON body -> 400
    const badJsonRes = await fetch(`${baseUrl}/api/jobs`, {
        method: "POST",
        headers: {
            authorization: `Bearer ${devToken}`,
            "content-type": "application/json",
        },
        body: '{"jobName": "broken", "payload": ',
    });
    const badJsonBody = await badJsonRes.json();
    assert.equal(badJsonRes.status, 400);
    assert.equal(badJsonBody.success, false);
    assert.equal(badJsonBody.message, "Invalid JSON payload");

    // 2. Expired JWT -> 401
    const expiredToken = jwt.sign(
        { id: "phase5-dev-id", role: "DEVELOPER" },
        process.env.JWT_ACCESS_SECRET,
        { algorithm: "HS256", expiresIn: -10 }
    );
    const expiredRes = await fetch(`${baseUrl}/api/jobs`, {
        headers: { authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(expiredRes.status, 401);

    // 3. Tampered JWT signature -> 401
    const parts = devToken.split(".");
    const tamperedSig =
        parts[2].slice(0, -1) + (parts[2].endsWith("a") ? "b" : "a");
    const tamperedToken = `${parts[0]}.${parts[1]}.${tamperedSig}`;
    const tamperedRes = await fetch(`${baseUrl}/api/jobs`, {
        headers: { authorization: `Bearer ${tamperedToken}` },
    });
    assert.equal(tamperedRes.status, 401);

    // 4. Missing Bearer prefix -> 401
    const rawAuthRes = await fetch(`${baseUrl}/api/jobs`, {
        headers: { authorization: devToken },
    });
    assert.equal(rawAuthRes.status, 401);

    // 5. Missing RBAC permissions (DEVELOPER on ADMIN-only routes) -> 403
    for (const [method, endpoint] of [
        ["GET", "/api/workers"],
        ["GET", "/api/workers/not-a-valid-uuid"],
        ["GET", "/api/dlq"],
        ["PATCH", "/api/dlq/not-a-valid-uuid/replay"],
        ["DELETE", "/api/dlq/not-a-valid-uuid"],
        ["GET", "/api/metrics"],
    ]) {
        const res = await fetch(`${baseUrl}${endpoint}`, {
            method,
            headers: { authorization: `Bearer ${devToken}` },
        });
        assert.equal(res.status, 403, `Expected 403 for ${method} ${endpoint}`);
    }

    // 6. Invalid / non-existent resource IDs return clean 404 (not 500)
    for (const [method, endpoint, token] of [
        ["GET", "/api/jobs/not-a-valid-uuid-!@", devToken],
        ["PATCH", "/api/jobs/not-a-valid-uuid-!@/retry", devToken],
        ["GET", "/api/workers/not-a-valid-uuid-!@", adminToken],
        ["PATCH", "/api/dlq/not-a-valid-uuid-!@/replay", adminToken],
        ["DELETE", "/api/dlq/not-a-valid-uuid-!@", adminToken],
    ]) {
        const res = await fetch(`${baseUrl}${endpoint}`, {
            method,
            headers: { authorization: `Bearer ${token}` },
        });
        assert.equal(res.status, 404, `Expected 404 for ${method} ${endpoint}`);
    }

    // 7. Invalid job creation payloads -> 400
    for (const invalidPayload of [
        { jobName: "bad-priority-high", payload: {}, priority: 999 },
        { jobName: "bad-priority-float", payload: {}, priority: 1.5 },
        { jobName: "bad-attempts-zero", payload: {}, maxAttempts: 0 },
        { jobName: "bad-attempts-high", payload: {}, maxAttempts: 100 },
        { jobName: "bad-payload-type", payload: "not-an-object" },
    ]) {
        const res = await fetch(`${baseUrl}/api/jobs`, {
            method: "POST",
            headers: {
                authorization: `Bearer ${devToken}`,
                "content-type": "application/json",
            },
            body: JSON.stringify(invalidPayload),
        });
        assert.equal(res.status, 400);
    }
});
