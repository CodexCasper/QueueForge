const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");

// .env is only used for DATABASE_URL. Auth/CORS/rate-limit settings are pinned below
// so these tests are deterministic regardless of local configuration.
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

process.env.JWT_ACCESS_SECRET = "phase4-test-access-secret";
process.env.JWT_REFRESH_SECRET = "phase4-test-refresh-secret";
process.env.JWT_ACCESS_EXPIRES_IN = "15m";
process.env.JWT_REFRESH_EXPIRES_IN = "7d";
process.env.CORS_ORIGIN = "http://localhost:5173";
process.env.AUTH_RATE_LIMIT_MAX = "1000";
process.env.API_RATE_LIMIT_MAX = "100000";

const prisma = require("../src/config/prisma");
const hashToken = require("../src/utils/tokenHash");
const { generateAccessToken } = require("../src/config/jwt");
const { getAllowedOrigins } = require("../src/config/cors");

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PASSWORD = "Phase4Password!1";

const createdUserIds = [];
const createdJobIds = [];
const createdWorkerIds = [];

const loadApp = () => {
    delete require.cache[require.resolve("../src/app")];
    return require("../src/app");
};

const startServer = async (app) => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return { server, baseUrl: `http://127.0.0.1:${port}` };
};

const stopServer = (server) =>
    new Promise((resolve) => server.close(resolve));

let main;

const makeRequest = (baseUrl) => async (method, urlPath, opts = {}) => {
    const { token, body, cookie, headers: extraHeaders } = opts;
    const headers = { ...extraHeaders };
    if (token) headers.authorization = `Bearer ${token}`;
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";

    const res = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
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
        headers: res.headers,
        cookies: res.headers.getSetCookie(),
        body: json,
    };
};

let request;

/** Returns the non-empty refresh token value from a response's Set-Cookie, or null. */
const refreshCookieValue = (res) => {
    for (const cookie of res.cookies) {
        const match = /^refreshToken=([^;]*)/.exec(cookie);
        if (match && match[1]) {
            return match[1];
        }
    }
    return null;
};

const isRefreshCookieCleared = (res) =>
    res.cookies.some((cookie) => /^refreshToken=;/.test(cookie));

const asCookie = (token) => `refreshToken=${token}`;

const emailFor = (label) => `phase4-${runId}-${label}@example.test`;

async function registerUser(label) {
    const res = await request("POST", "/api/auth/register", {
        body: { name: `Phase4 ${label}`, email: emailFor(label), password: PASSWORD },
    });
    assert.equal(res.status, 201, `register ${label} failed: ${JSON.stringify(res.body)}`);
    createdUserIds.push(res.body.data.user.id);
    return {
        user: res.body.data.user,
        accessToken: res.body.data.accessToken,
        refreshToken: refreshCookieValue(res),
    };
}

async function login(label, password = PASSWORD) {
    return request("POST", "/api/auth/login", {
        body: { email: emailFor(label), password },
    });
}

async function createAdmin(label) {
    const user = await prisma.user.create({
        data: {
            name: `Phase4 ${label}`,
            email: emailFor(label),
            password: await bcrypt.hash(PASSWORD, 10),
            role: "ADMIN",
        },
    });
    createdUserIds.push(user.id);

    const res = await login(label);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.user.role, "ADMIN");
    return { user, accessToken: res.body.data.accessToken };
}

async function createJobRow(overrides = {}) {
    const job = await prisma.job.create({
        data: {
            jobName: `phase4-job-${runId}`,
            payload: { testRun: runId },
            ...overrides,
        },
    });
    createdJobIds.push(job.id);
    return job;
}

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
    const jobIds = jobs.map((job) => job.id);

    await prisma.deadLetterJob.deleteMany({ where: { originalJobId: { in: jobIds } } });
    await prisma.job.deleteMany({ where: { id: { in: jobIds } } });
    await prisma.worker.deleteMany({ where: { id: { in: createdWorkerIds } } });
    // Sessions are removed by ON DELETE CASCADE.
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });

    createdUserIds.length = 0;
    createdJobIds.length = 0;
    createdWorkerIds.length = 0;
}

test.before(async () => {
    main = await startServer(loadApp());
    request = makeRequest(main.baseUrl);
});

test.afterEach(async () => {
    await cleanup();
});

test.after(async () => {
    await cleanup();
    await stopServer(main.server);
    await prisma.$disconnect();
});

test("1. register/login persist only a hashed Session and set an httpOnly SameSite=Strict cookie", async () => {
    // Role escalation attempt via body must be ignored.
    const reg = await request("POST", "/api/auth/register", {
        body: {
            name: "Phase4 one",
            email: emailFor("one"),
            password: PASSWORD,
            role: "ADMIN",
        },
    });
    assert.equal(reg.status, 201);
    const userId = reg.body.data.user.id;
    createdUserIds.push(userId);
    assert.equal(reg.body.data.user.role, "DEVELOPER");

    const rawRefresh = refreshCookieValue(reg);
    assert.ok(rawRefresh, "refresh cookie must be set");

    const setCookie = reg.cookies.find((c) => c.startsWith("refreshToken="));
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Strict/i);
    assert.equal(
        reg.body.data.refreshToken,
        undefined,
        "refresh token must not appear in the response body"
    );

    // Access token is a 15 minute JWT.
    const decoded = jwt.decode(reg.body.data.accessToken);
    assert.equal(decoded.exp - decoded.iat, 15 * 60);
    assert.equal(decoded.role, "DEVELOPER");

    // Exactly one hashed session; the raw token is nowhere in the row.
    const sessions = await prisma.session.findMany({ where: { userId } });
    assert.equal(sessions.length, 1);
    const [session] = sessions;
    assert.match(session.tokenHash, /^[0-9a-f]{64}$/);
    assert.equal(session.tokenHash, hashToken(rawRefresh));
    assert.notEqual(session.tokenHash, rawRefresh);
    assert.ok(!JSON.stringify(session).includes(rawRefresh));
    assert.equal(session.revokedAt, null);
    assert.equal(session.replacedByTokenHash, null);
    assert.ok(session.expiresAt.getTime() > Date.now());
    assert.ok(session.familyId);
    assert.ok(session.userAgent, "user agent is recorded");
    assert.ok(session.ipAddress, "ip address is recorded");

    // The legacy plaintext column is not used, and the password is a bcrypt hash.
    const dbUser = await prisma.user.findUnique({ where: { id: userId } });
    assert.equal(dbUser.refreshToken, null);
    assert.match(dbUser.password, /^\$2[aby]\$/);
    assert.notEqual(dbUser.password, PASSWORD);

    // Login creates a second session in a new family with its own cookie.
    const loginRes = await login("one");
    assert.equal(loginRes.status, 200);
    const loginRaw = refreshCookieValue(loginRes);
    assert.ok(loginRaw);
    assert.notEqual(loginRaw, rawRefresh);
    assert.match(
        loginRes.cookies.find((c) => c.startsWith("refreshToken=")),
        /HttpOnly.*SameSite=Strict|SameSite=Strict.*HttpOnly/is
    );

    const afterLogin = await prisma.session.findMany({ where: { userId } });
    assert.equal(afterLogin.length, 2);
    assert.equal(new Set(afterLogin.map((s) => s.familyId)).size, 2);

    // Bad credentials are rejected without creating a session.
    const bad = await login("one", "wrong-password");
    assert.equal(bad.status, 401);
    assert.equal(bad.body.success, false);
    assert.equal(await prisma.session.count({ where: { userId } }), 2);

    // The issued access token works on a protected route.
    const me = await request("GET", "/api/users/me", { token: loginRes.body.data.accessToken });
    assert.equal(me.status, 200);
    assert.equal(me.body.data.email, emailFor("one"));
});

test("2. refresh rotates tokens, invalidates the old one, and reuse revokes the whole family", async () => {
    const first = await registerUser("rot");
    const otherLogin = await login("rot");
    const otherRaw = refreshCookieValue(otherLogin);

    // Missing / garbage tokens are rejected.
    const noCookie = await request("POST", "/api/auth/refresh");
    assert.equal(noCookie.status, 401);
    const garbage = await request("POST", "/api/auth/refresh", { cookie: asCookie("not-a-jwt") });
    assert.equal(garbage.status, 401);

    // Rotation.
    const r1 = await request("POST", "/api/auth/refresh", { cookie: asCookie(first.refreshToken) });
    assert.equal(r1.status, 200);
    assert.ok(r1.body.data.accessToken);
    const second = refreshCookieValue(r1);
    assert.ok(second);
    assert.notEqual(second, first.refreshToken);
    assert.match(
        r1.cookies.find((c) => c.startsWith("refreshToken=")),
        /HttpOnly/i
    );

    const oldSession = await prisma.session.findUnique({ where: { tokenHash: hashToken(first.refreshToken) } });
    const newSession = await prisma.session.findUnique({ where: { tokenHash: hashToken(second) } });
    assert.ok(oldSession.revokedAt instanceof Date);
    assert.equal(oldSession.replacedByTokenHash, hashToken(second));
    assert.equal(newSession.revokedAt, null);
    assert.equal(newSession.familyId, oldSession.familyId);

    // The new access token is usable.
    const me = await request("GET", "/api/users/me", { token: r1.body.data.accessToken });
    assert.equal(me.status, 200);

    // Reuse of the rotated token: 401, cookie cleared, whole family revoked.
    const reuse = await request("POST", "/api/auth/refresh", { cookie: asCookie(first.refreshToken) });
    assert.equal(reuse.status, 401);
    assert.equal(reuse.body.success, false);
    assert.ok(isRefreshCookieCleared(reuse), "cookie must be cleared on reuse");

    const family = await prisma.session.findMany({ where: { familyId: oldSession.familyId } });
    assert.equal(family.length, 2);
    assert.ok(family.every((s) => s.revokedAt instanceof Date), "entire family must be revoked");

    // The legitimate successor is now dead too.
    const successor = await request("POST", "/api/auth/refresh", { cookie: asCookie(second) });
    assert.equal(successor.status, 401);

    // A different login (different family) is unaffected.
    const otherSession = await prisma.session.findUnique({ where: { tokenHash: hashToken(otherRaw) } });
    assert.equal(otherSession.revokedAt, null);
    const otherRefresh = await request("POST", "/api/auth/refresh", { cookie: asCookie(otherRaw) });
    assert.equal(otherRefresh.status, 200);
});

test("2b. concurrent refresh with the same token lets exactly one win and revokes the family", async () => {
    const user = await registerUser("race");

    const results = await Promise.all([
        request("POST", "/api/auth/refresh", { cookie: asCookie(user.refreshToken) }),
        request("POST", "/api/auth/refresh", { cookie: asCookie(user.refreshToken) }),
    ]);

    assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);

    const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(user.refreshToken) } });
    const family = await prisma.session.findMany({ where: { familyId: session.familyId } });
    assert.ok(family.every((s) => s.revokedAt instanceof Date), "family must be fully revoked after a reuse race");
});

test("3a. logout revokes the active session and clears the cookie", async () => {
    const user = await registerUser("logout");

    // Cookie-driven: no Authorization header required.
    const out = await request("POST", "/api/auth/logout", { cookie: asCookie(user.refreshToken) });
    assert.equal(out.status, 200);
    assert.equal(out.body.success, true);
    assert.ok(isRefreshCookieCleared(out));

    const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(user.refreshToken) } });
    assert.ok(session.revokedAt instanceof Date);

    const refreshAfter = await request("POST", "/api/auth/refresh", { cookie: asCookie(user.refreshToken) });
    assert.equal(refreshAfter.status, 401);

    // Idempotent without a cookie.
    const again = await request("POST", "/api/auth/logout");
    assert.equal(again.status, 200);
});

test("3b. change-password revokes all of the user's sessions", async () => {
    const reg = await registerUser("pw");
    const second = await login("pw");
    const secondRaw = refreshCookieValue(second);
    const token = second.body.data.accessToken;

    // Wrong current password: rejected, sessions untouched.
    const wrong = await request("PATCH", "/api/users/change-password", {
        token,
        body: { currentPassword: "not-the-password", newPassword: "BrandNewPassword!2" },
    });
    assert.equal(wrong.status, 401);
    assert.equal(
        await prisma.session.count({ where: { userId: reg.user.id, revokedAt: null } }),
        2
    );

    const changed = await request("PATCH", "/api/users/change-password", {
        token,
        body: { currentPassword: PASSWORD, newPassword: "BrandNewPassword!2" },
    });
    assert.equal(changed.status, 200);
    assert.ok(isRefreshCookieCleared(changed));

    const sessions = await prisma.session.findMany({ where: { userId: reg.user.id } });
    assert.equal(sessions.length, 2);
    assert.ok(sessions.every((s) => s.revokedAt instanceof Date), "all sessions must be revoked");

    assert.equal(
        (await request("POST", "/api/auth/refresh", { cookie: asCookie(reg.refreshToken) })).status,
        401
    );
    assert.equal(
        (await request("POST", "/api/auth/refresh", { cookie: asCookie(secondRaw) })).status,
        401
    );

    // New password works, old one does not.
    assert.equal((await login("pw", "BrandNewPassword!2")).status, 200);
    assert.equal((await login("pw", PASSWORD)).status, 401);
});

test("4a. DEVELOPER owns jobs; ADMIN sees everything; cross-user access is 403", async () => {
    const devA = await registerUser("devA");
    const devB = await registerUser("devB");
    const admin = await createAdmin("admin");

    // createdById is taken from the token, never from the body.
    const createdA = await request("POST", "/api/jobs", {
        token: devA.accessToken,
        body: { jobName: "phase4-a", payload: {}, createdById: devB.user.id },
    });
    assert.equal(createdA.status, 201);
    assert.equal(createdA.body.data.createdById, devA.user.id);
    const jobA = createdA.body.data;

    const createdB = await request("POST", "/api/jobs", {
        token: devB.accessToken,
        body: { jobName: "phase4-b", payload: {} },
    });
    assert.equal(createdB.status, 201);
    assert.equal(createdB.body.data.createdById, devB.user.id);
    const jobB = createdB.body.data;
    createdJobIds.push(jobA.id, jobB.id);

    const unowned = await createJobRow({ jobName: "phase4-unowned", status: "FAILED", attempts: 3 });

    // Listing is strictly scoped: own jobs only for DEVELOPER, everything for ADMIN.
    const listA = await request("GET", "/api/jobs", { token: devA.accessToken });
    assert.equal(listA.status, 200);
    const idsA = listA.body.data.map((j) => j.id);
    assert.ok(idsA.includes(jobA.id));
    assert.ok(!idsA.includes(unowned.id));
    assert.ok(!idsA.includes(jobB.id));

    const listAdmin = await request("GET", "/api/jobs", { token: admin.accessToken });
    const idsAdmin = listAdmin.body.data.map((j) => j.id);
    assert.ok(idsAdmin.includes(jobA.id));
    assert.ok(idsAdmin.includes(jobB.id));
    assert.ok(idsAdmin.includes(unowned.id));

    // Get by id: DEVELOPER gets 403 on other users' AND unowned (createdById: null) jobs.
    assert.equal((await request("GET", `/api/jobs/${jobA.id}`, { token: devA.accessToken })).status, 200);
    const forbiddenGet = await request("GET", `/api/jobs/${jobB.id}`, { token: devA.accessToken });
    assert.equal(forbiddenGet.status, 403);
    assert.equal(forbiddenGet.body.success, false);
    assert.equal((await request("GET", `/api/jobs/${jobA.id}`, { token: devB.accessToken })).status, 403);
    assert.equal((await request("GET", `/api/jobs/${jobA.id}`, { token: admin.accessToken })).status, 200);
    assert.equal((await request("GET", `/api/jobs/${unowned.id}`, { token: devA.accessToken })).status, 403);
    assert.equal((await request("PATCH", `/api/jobs/${unowned.id}/retry`, { token: devA.accessToken })).status, 403);
    assert.equal((await request("GET", `/api/jobs/${unowned.id}`, { token: admin.accessToken })).status, 200);

    // Retry: owner and admin may; another developer may not.
    await prisma.job.update({ where: { id: jobA.id }, data: { status: "FAILED", attempts: 3 } });

    const foreignRetry = await request("PATCH", `/api/jobs/${jobA.id}/retry`, { token: devB.accessToken });
    assert.equal(foreignRetry.status, 403);
    assert.equal((await prisma.job.findUnique({ where: { id: jobA.id } })).status, "FAILED");

    const ownRetry = await request("PATCH", `/api/jobs/${jobA.id}/retry`, { token: devA.accessToken });
    assert.equal(ownRetry.status, 200);
    assert.equal(ownRetry.body.data.status, "PENDING");
    assert.equal(ownRetry.body.data.attempts, 0);

    await prisma.job.update({ where: { id: jobA.id }, data: { status: "FAILED", attempts: 3 } });
    const adminRetry = await request("PATCH", `/api/jobs/${jobA.id}/retry`, { token: admin.accessToken });
    assert.equal(adminRetry.status, 200);
    assert.equal(adminRetry.body.data.status, "PENDING");

    // Ownership check happens before the state check.
    const foreignRetryPending = await request("PATCH", `/api/jobs/${jobB.id}/retry`, { token: devA.accessToken });
    assert.equal(foreignRetryPending.status, 403);

    // Profile routes are open to both roles.
    assert.equal((await request("GET", "/api/users/me", { token: devA.accessToken })).status, 200);
    assert.equal((await request("GET", "/api/users/me", { token: admin.accessToken })).status, 200);
});

test("4b. DLQ, workers and metrics are ADMIN-only", async () => {
    const dev = await registerUser("devOnly");
    const admin = await createAdmin("admin2");

    const failedJob = await createJobRow({ jobName: "phase4-dlq", status: "FAILED", attempts: 3 });
    const dlq = await prisma.deadLetterJob.create({
        data: {
            originalJobId: failedJob.id,
            jobName: failedJob.jobName,
            payload: failedJob.payload,
            priority: 0,
            attempts: 3,
            maxAttempts: 3,
            failureReason: "phase4 seeded failure",
        },
    });
    const worker = await prisma.worker.create({ data: { workerName: `phase4-worker-${runId}` } });
    createdWorkerIds.push(worker.id);

    const adminOnly = [
        ["GET", "/api/dlq"],
        ["PATCH", `/api/dlq/${dlq.id}/replay`],
        ["DELETE", `/api/dlq/${dlq.id}`],
        ["GET", "/api/workers"],
        ["GET", `/api/workers/${worker.id}`],
        ["GET", "/api/metrics"],
    ];

    for (const [method, url] of adminOnly) {
        const anon = await request(method, url);
        assert.equal(anon.status, 401, `anonymous ${method} ${url}`);

        const forbidden = await request(method, url, { token: dev.accessToken });
        assert.equal(forbidden.status, 403, `developer ${method} ${url}`);
        assert.equal(forbidden.body.success, false);
    }

    // The forbidden attempts changed nothing.
    assert.equal((await prisma.job.findUnique({ where: { id: failedJob.id } })).status, "FAILED");
    const untouched = await prisma.deadLetterJob.findUnique({ where: { id: dlq.id } });
    assert.ok(untouched);
    assert.equal(untouched.replayedAt, null);

    // A token signed with the wrong secret is rejected outright.
    const forged = jwt.sign({ id: dev.user.id, role: "ADMIN" }, "some-other-secret");
    assert.equal((await request("GET", "/api/metrics", { token: forged })).status, 401);

    // ADMIN succeeds on all of them.
    const list = await request("GET", "/api/dlq", { token: admin.accessToken });
    assert.equal(list.status, 200);
    assert.ok(list.body.data.some((row) => row.id === dlq.id));

    assert.equal((await request("GET", "/api/workers", { token: admin.accessToken })).status, 200);
    assert.equal((await request("GET", `/api/workers/${worker.id}`, { token: admin.accessToken })).status, 200);

    const metrics = await request("GET", "/api/metrics", { token: admin.accessToken });
    assert.equal(metrics.status, 200);
    assert.ok(metrics.body.data.jobs);
    assert.ok(metrics.body.data.workers);

    const replay = await request("PATCH", `/api/dlq/${dlq.id}/replay`, { token: admin.accessToken });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.data.id, failedJob.id);
    assert.equal(replay.body.data.status, "PENDING");

    const del = await request("DELETE", `/api/dlq/${dlq.id}`, { token: admin.accessToken });
    assert.equal(del.status, 200);
    assert.equal(await prisma.deadLetterJob.findUnique({ where: { id: dlq.id } }), null);
});

test("5a. security headers and credentialed CORS are present", async () => {
    const res = await request("GET", "/");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.ok(res.headers.get("x-frame-options"));
    assert.ok(res.headers.get("strict-transport-security"));
    assert.equal(res.headers.get("x-powered-by"), null);

    const origin = "http://localhost:5173";

    const simple = await request("GET", "/", { headers: { origin } });
    assert.equal(simple.headers.get("access-control-allow-origin"), origin);
    assert.equal(simple.headers.get("access-control-allow-credentials"), "true");

    const preflight = await request("OPTIONS", "/api/jobs", {
        headers: {
            origin,
            "access-control-request-method": "PATCH",
            "access-control-request-headers": "authorization,content-type",
        },
    });
    assert.ok([200, 204].includes(preflight.status));
    assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
    assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");

    // Origins outside the allow-list get no CORS grant.
    const evil = await request("GET", "/", { headers: { origin: "http://evil.example" } });
    assert.equal(evil.headers.get("access-control-allow-origin"), null);

    // Wildcards are never honoured for a credentialed API; unset falls back to the Vite default.
    const previous = process.env.CORS_ORIGIN;
    try {
        process.env.CORS_ORIGIN = "*, http://a.test , http://b.test";
        assert.deepEqual(getAllowedOrigins(), ["http://a.test", "http://b.test"]);
        delete process.env.CORS_ORIGIN;
        assert.deepEqual(getAllowedOrigins(), ["http://localhost:5173"]);
    } finally {
        process.env.CORS_ORIGIN = previous;
    }
});

test("5b. /api/auth is rate limited and returns the standard error shape", async () => {
    const previous = process.env.AUTH_RATE_LIMIT_MAX;
    process.env.AUTH_RATE_LIMIT_MAX = "3";

    let limited;
    try {
        limited = await startServer(loadApp());
    } finally {
        process.env.AUTH_RATE_LIMIT_MAX = previous;
    }

    try {
        const limitedRequest = makeRequest(limited.baseUrl);
        const attempt = () =>
            limitedRequest("POST", "/api/auth/login", {
                body: { email: emailFor("nobody"), password: "whatever-password" },
            });

        for (let i = 0; i < 3; i += 1) {
            const res = await attempt();
            assert.equal(res.status, 401, `attempt ${i + 1} should reach the handler`);
            assert.ok(res.headers.get("ratelimit-policy"), "rate limit headers are sent");
        }

        const blocked = await attempt();
        assert.equal(blocked.status, 429);
        assert.equal(blocked.body.success, false);
        assert.ok(blocked.body.message);

        // Only /api/auth is under the strict limiter.
        assert.equal((await limitedRequest("GET", "/")).status, 200);
    } finally {
        await stopServer(limited.server);
    }
});

test("generateAccessToken tokens for unknown roles are rejected by RBAC", async () => {
    const token = generateAccessToken({ id: "someone", role: "GUEST" });
    assert.equal((await request("GET", "/api/jobs", { token })).status, 403);
    assert.equal((await request("GET", "/api/metrics", { token })).status, 403);
});
