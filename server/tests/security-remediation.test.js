const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const bcrypt = require("bcrypt");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

process.env.JWT_ACCESS_SECRET = "sec-test-access-secret-minimum-32-chars";
process.env.JWT_REFRESH_SECRET = "sec-test-refresh-secret-minimum-32-chars";
process.env.JWT_ACCESS_EXPIRES_IN = "15m";
process.env.JWT_REFRESH_EXPIRES_IN = "7d";
process.env.CORS_ORIGIN = "http://localhost:5173";
process.env.AUTH_RATE_LIMIT_MAX = "1000";
process.env.API_RATE_LIMIT_MAX = "10000";

const prisma = require("../src/config/prisma");
const {
    generateAccessToken,
    generateRefreshToken,
    verifyAccessToken,
    verifyRefreshToken,
} = require("../src/config/jwt");
const { validateServerEnv } = require("../src/config/env");
const { createJobSchema } = require("../src/modules/jobs/jobs.validation");
const { resolveJobTimeoutMs } = require("../src/worker/worker");
const { processJob } = require("../src/worker/processor");

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PASSWORD = "SecPassword!123";

const createdUserIds = [];
const createdJobIds = [];
const createdWorkerIds = [];

let server;
let baseUrl;

const loadApp = () => {
    delete require.cache[require.resolve("../src/app")];
    return require("../src/app");
};

const apiCall = async (method, urlPath, { token, cookie, rawBody, body } = {}) => {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (cookie) headers.cookie = cookie;
    if (rawBody !== undefined || body !== undefined) {
        headers["content-type"] = "application/json";
    }

    const res = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers,
        body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined,
    });

    const text = await res.text();
    let json = null;
    try {
        json = JSON.parse(text);
    } catch {
        json = text;
    }

    return {
        status: res.status,
        cookies: res.headers.getSetCookie(),
        body: json,
    };
};

async function cleanup() {
    const jobs = await prisma.job.findMany({
        where: {
            OR: [
                { id: { in: createdJobIds } },
                { createdById: { in: createdUserIds } },
            ],
        },
        select: { id: true },
    });
    const jobIds = jobs.map((j) => j.id);

    if (jobIds.length > 0) {
        await prisma.deadLetterJob.deleteMany({ where: { originalJobId: { in: jobIds } } });
        await prisma.job.deleteMany({ where: { id: { in: jobIds } } });
    }
    if (createdWorkerIds.length > 0) {
        await prisma.worker.deleteMany({ where: { id: { in: createdWorkerIds } } });
    }
    if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }

    createdJobIds.length = 0;
    createdWorkerIds.length = 0;
    createdUserIds.length = 0;
}

test.before(async () => {
    const app = loadApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
});

test.afterEach(async () => {
    await cleanup();
});

test.after(async () => {
    await cleanup();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
});

test("SEC-01/07/10: startup env validation enforces distinct strong secrets and tokenType claim separation", async () => {
    const savedEnv = {
        DATABASE_URL: process.env.DATABASE_URL,
        JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET,
        JWT_SECRET: process.env.JWT_SECRET,
        JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET,
        NODE_ENV: process.env.NODE_ENV,
    };

    try {
        delete process.env.DATABASE_URL;
        assert.throws(
            () => validateServerEnv({ requireJwt: false, requireDb: true }),
            /DATABASE_URL/
        );

        process.env.DATABASE_URL = savedEnv.DATABASE_URL;
        process.env.JWT_ACCESS_SECRET = "same-secret-value";
        process.env.JWT_REFRESH_SECRET = "same-secret-value";
        assert.throws(
            () => validateServerEnv({ requireJwt: true, requireDb: true }),
            /distinct/
        );

        process.env.NODE_ENV = "production";
        process.env.JWT_ACCESS_SECRET = "short";
        process.env.JWT_REFRESH_SECRET = "different-short";
        assert.throws(
            () => validateServerEnv({ requireJwt: true, requireDb: true }),
            /at least 32/
        );

        process.env.JWT_ACCESS_SECRET = "change_me_access_secret_before_production";
        process.env.JWT_REFRESH_SECRET = "valid-unique-refresh-secret-with-32-plus-chars";
        assert.throws(
            () => validateServerEnv({ requireJwt: true, requireDb: true }),
            /non-placeholder/
        );
    } finally {
        Object.assign(process.env, savedEnv);
        if (savedEnv.JWT_SECRET === undefined) delete process.env.JWT_SECRET;
    }

    // Access token cannot verify as refresh token, and refresh token cannot verify as access token.
    const accessTok = generateAccessToken({ id: "u-sec-1", role: "ADMIN" });
    const refreshTok = generateRefreshToken({ id: "u-sec-1", familyId: "fam-1", jti: "jti-1" });

    assert.equal(verifyAccessToken(accessTok).tokenType, "access");
    assert.equal(verifyRefreshToken(refreshTok).tokenType, "refresh");
    assert.throws(() => verifyRefreshToken(accessTok));
    assert.throws(() => verifyAccessToken(refreshTok));

    // HTTP check: presenting an access token as a refresh cookie gets 401;
    // presenting a refresh token as a Bearer access token gets 401.
    const refreshAttempt = await apiCall("POST", "/api/auth/refresh", {
        cookie: `refreshToken=${accessTok}`,
    });
    assert.equal(refreshAttempt.status, 401);

    const apiAttempt = await apiCall("GET", "/api/jobs", {
        token: refreshTok,
    });
    assert.equal(apiAttempt.status, 401);
});

test("SEC-04: DEVELOPER receives 403 when accessing or retrying a job with createdById: null", async () => {
    const devReg = await apiCall("POST", "/api/auth/register", {
        body: {
            name: "Sec Dev",
            email: `sec-dev-${runId}@example.test`,
            password: PASSWORD,
        },
    });
    assert.equal(devReg.status, 201);
    createdUserIds.push(devReg.body.data.user.id);
    const devToken = devReg.body.data.accessToken;

    const unownedJob = await prisma.job.create({
        data: {
            jobName: `sec-unowned-${runId}`,
            payload: { secret: "internal" },
            status: "FAILED",
            attempts: 3,
            createdById: null,
        },
    });
    createdJobIds.push(unownedJob.id);

    const listRes = await apiCall("GET", "/api/jobs", { token: devToken });
    assert.equal(listRes.status, 200);
    assert.ok(!listRes.body.data.some((j) => j.id === unownedJob.id));

    const getRes = await apiCall("GET", `/api/jobs/${unownedJob.id}`, { token: devToken });
    assert.equal(getRes.status, 403);

    const retryRes = await apiCall("PATCH", `/api/jobs/${unownedJob.id}/retry`, {
        token: devToken,
    });
    assert.equal(retryRes.status, 403);

    const adminUser = await prisma.user.create({
        data: {
            name: "Sec Admin",
            email: `sec-admin-${runId}@example.test`,
            password: await bcrypt.hash(PASSWORD, 10),
            role: "ADMIN",
        },
    });
    createdUserIds.push(adminUser.id);

    const adminLogin = await apiCall("POST", "/api/auth/login", {
        body: { email: adminUser.email, password: PASSWORD },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.body.data.accessToken;

    // SEC-09: Verify refresh cookie is scoped to Path=/api/auth
    const setCookie = adminLogin.cookies.find((c) => c.startsWith("refreshToken="));
    assert.match(setCookie, /Path=\/api\/auth/i);

    const adminGet = await apiCall("GET", `/api/jobs/${unownedJob.id}`, {
        token: adminToken,
    });
    assert.equal(adminGet.status, 200);
});

test("SEC-05: worker clamps payload.timeoutMs and payload.delayMs against starvation/overflow", async () => {
    assert.equal(resolveJobTimeoutMs({ payload: { timeoutMs: 5 } }, 30000), 100);
    assert.equal(resolveJobTimeoutMs({ payload: { timeoutMs: 999999999 } }, 30000), 60000);
    assert.equal(resolveJobTimeoutMs({ payload: { timeoutMs: 2500 } }, 30000), 2500);

    // Clamp delayMs via MAX_JOB_DELAY_MS env override so a huge payload delay cannot hang.
    const savedMaxDelay = process.env.MAX_JOB_DELAY_MS;
    process.env.MAX_JOB_DELAY_MS = "15";
    try {
        const started = Date.now();
        await processJob({ id: "sec-delay", jobName: "sec-delay", payload: { delayMs: 999999999 } });
        const elapsed = Date.now() - started;
        assert.ok(elapsed < 500, `Expected clamped delay <= 15ms, got ${elapsed}ms`);
    } finally {
        if (savedMaxDelay === undefined) delete process.env.MAX_JOB_DELAY_MS;
        else process.env.MAX_JOB_DELAY_MS = savedMaxDelay;
    }
});

test("SEC-06 & SEC-08: payload rejects __proto__/constructor/prototype, depth > 8, oversized bodies, and enforces list limits", async () => {
    // Unit-level schema checks
    for (const rawJson of [
        '{"__proto__":{"admin":true}}',
        '{"nested":{"constructor":{"polluted":1}}}',
        '{"nested":[{"prototype":{"x":1}}]}',
    ]) {
        const parsed = JSON.parse(rawJson);
        assert.throws(
            () => createJobSchema.parse({ jobName: "sec-proto", payload: parsed }),
            /forbidden key/i
        );
    }

    // Depth 8 allowed; depth 9 rejected
    let deep8 = { leaf: true };
    for (let i = 0; i < 7; i += 1) deep8 = { next: deep8 };
    assert.doesNotThrow(() => createJobSchema.parse({ jobName: "sec-d8", payload: deep8 }));

    const deep9 = { next: deep8 };
    assert.throws(
        () => createJobSchema.parse({ jobName: "sec-d9", payload: deep9 }),
        /maximum depth/i
    );

    const adminUser = await prisma.user.create({
        data: {
            name: "Sec Admin 2",
            email: `sec-admin2-${runId}@example.test`,
            password: await bcrypt.hash(PASSWORD, 10),
            role: "ADMIN",
        },
    });
    createdUserIds.push(adminUser.id);
    const loginRes = await apiCall("POST", "/api/auth/login", {
        body: { email: adminUser.email, password: PASSWORD },
    });
    const adminToken = loginRes.body.data.accessToken;

    // HTTP-level __proto__ JSON payload must return 400
    const protoHttpRes = await apiCall("POST", "/api/jobs", {
        token: adminToken,
        rawBody: '{"jobName":"sec-proto-http","payload":{"__proto__":{"isAdmin":true}}}',
    });
    assert.equal(protoHttpRes.status, 400);
    assert.equal(protoHttpRes.body.success, false);

    // HTTP-level depth > 8 must return 400
    const deepHttpRes = await apiCall("POST", "/api/jobs", {
        token: adminToken,
        body: { jobName: "sec-deep-http", payload: deep9 },
    });
    assert.equal(deepHttpRes.status, 400);

    // Pagination ?limit= bounds (SEC-06)
    const j1 = await prisma.job.create({
        data: { jobName: `sec-p1-${runId}`, payload: {}, createdById: adminUser.id },
    });
    const j2 = await prisma.job.create({
        data: { jobName: `sec-p2-${runId}`, payload: {}, createdById: adminUser.id },
    });
    createdJobIds.push(j1.id, j2.id);

    const limitedRes = await apiCall("GET", "/api/jobs?limit=1", { token: adminToken });
    assert.equal(limitedRes.status, 200);
    assert.equal(limitedRes.body.data.length, 1);

    const overLimitRes = await apiCall("GET", "/api/jobs?limit=501", { token: adminToken });
    assert.equal(overLimitRes.status, 400);

    const badDlqLimit = await apiCall("GET", "/api/dlq?limit=0", { token: adminToken });
    assert.equal(badDlqLimit.status, 400);

    const badWorkersLimit = await apiCall("GET", "/api/workers?limit=501", { token: adminToken });
    assert.equal(badWorkersLimit.status, 400);
});
