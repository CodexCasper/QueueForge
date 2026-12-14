const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const bcrypt = require("bcrypt");

process.env.JWT_ACCESS_SECRET = "test-access-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
process.env.JWT_ACCESS_EXPIRES_IN = "15m";
process.env.JWT_REFRESH_EXPIRES_IN = "7d";

function createInMemoryPrisma() {
    const state = {
        jobs: [],
        dlq: [],
        workers: [],
        users: [],
        sessions: [],
        seq: 1,
    };

    const nextId = (prefix) => `${prefix}-${state.seq++}`;

    const client = {
        _state: state,
        reset() {
            state.jobs = [];
            state.dlq = [];
            state.workers = [];
            state.users = [];
            state.sessions = [];
            state.seq = 1;
        },
        async $transaction(fn) {
            return fn(client);
        },
        job: {
            async create({ data }) {
                const record = {
                    id: data.id || nextId("job"),
                    jobName: data.jobName,
                    payload: data.payload,
                    status: data.status || "PENDING",
                    priority: data.priority ?? 0,
                    attempts: data.attempts ?? 0,
                    maxAttempts: data.maxAttempts ?? 3,
                    totalAttempts: data.totalAttempts ?? 0,
                    nextRunAt: data.nextRunAt ?? new Date(),
                    createdById: data.createdById ?? null,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                };
                state.jobs.push(record);
                return record;
            },
            async findMany() {
                return [...state.jobs].reverse();
            },
            async findUnique({ where }) {
                return state.jobs.find((j) => j.id === where.id) || null;
            },
            async update({ where, data }) {
                const job = state.jobs.find((j) => j.id === where.id);
                if (!job) {
                    throw Object.assign(new Error("Record not found"), {
                        name: "PrismaClientKnownRequestError",
                        code: "P2025",
                    });
                }
                Object.assign(job, data, { updatedAt: new Date() });
                return job;
            },
            async updateMany({ where, data }) {
                const matches = state.jobs.filter(
                    (j) =>
                        (where.id === undefined || j.id === where.id) &&
                        (where.status === undefined || j.status === where.status)
                );
                for (const job of matches) {
                    Object.assign(job, data, { updatedAt: new Date() });
                }
                return { count: matches.length };
            },
            async count({ where } = {}) {
                if (!where) return state.jobs.length;
                return state.jobs.filter((j) => {
                    if (where.status !== undefined && j.status !== where.status) return false;
                    if (where.totalAttempts?.gt !== undefined && !(j.totalAttempts > where.totalAttempts.gt)) return false;
                    if (where.nextRunAt?.lte && !(new Date(j.nextRunAt) <= where.nextRunAt.lte)) return false;
                    if (where.nextRunAt?.gt && !(new Date(j.nextRunAt) > where.nextRunAt.gt)) return false;
                    return true;
                }).length;
            },
            async aggregate() {
                const sum = state.jobs.reduce((acc, j) => acc + (j.totalAttempts || 0), 0);
                return { _sum: { totalAttempts: sum } };
            },
            async groupBy() {
                const counts = new Map();
                for (const job of state.jobs) {
                    counts.set(job.status, (counts.get(job.status) || 0) + 1);
                }
                return Array.from(counts.entries()).map(([status, count]) => ({
                    status,
                    _count: { status: count },
                }));
            },
        },
        deadLetterJob: {
            async findMany() {
                return [...state.dlq].reverse();
            },
            async findUnique({ where }) {
                return state.dlq.find((d) => d.id === where.id) || null;
            },
            async delete({ where }) {
                const idx = state.dlq.findIndex((d) => d.id === where.id);
                if (idx === -1) {
                    throw Object.assign(new Error("Record not found"), {
                        name: "PrismaClientKnownRequestError",
                        code: "P2025",
                    });
                }
                const [removed] = state.dlq.splice(idx, 1);
                return removed;
            },
            async count({ where } = {}) {
                if (!where) return state.dlq.length;
                return state.dlq.filter((d) =>
                    where.replayedAt === null ? d.replayedAt === null : true
                ).length;
            },
        },
        worker: {
            async findMany() {
                return [...state.workers].reverse();
            },
            async findUnique({ where }) {
                return state.workers.find((w) => w.id === where.id) || null;
            },
            async count({ where } = {}) {
                if (!where) return state.workers.length;
                return state.workers.filter((w) => {
                    if (where.status !== undefined && w.status !== where.status) return false;
                    const hb = new Date(w.lastHeartBeat);
                    if (where.lastHeartBeat?.gte && !(hb >= where.lastHeartBeat.gte)) return false;
                    if (where.lastHeartBeat?.lt && !(hb < where.lastHeartBeat.lt)) return false;
                    return true;
                }).length;
            },
            async groupBy() {
                const counts = new Map();
                for (const w of state.workers) {
                    counts.set(w.status, (counts.get(w.status) || 0) + 1);
                }
                return Array.from(counts.entries()).map(([status, count]) => ({
                    status,
                    _count: { status: count },
                }));
            },
        },
        user: {
            async create({ data }) {
                if (state.users.some((u) => u.email === data.email)) {
                    throw Object.assign(new Error("Unique violation"), {
                        name: "PrismaClientKnownRequestError",
                        code: "P2002",
                    });
                }
                const record = {
                    id: nextId("user"),
                    name: data.name,
                    email: data.email,
                    password: data.password,
                    role: data.role || "DEVELOPER",
                    refreshToken: null,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                };
                state.users.push(record);
                return record;
            },
            async findUnique({ where }) {
                if (where.id) {
                    return state.users.find((u) => u.id === where.id) || null;
                }
                if (where.email) {
                    return state.users.find((u) => u.email === where.email) || null;
                }
                return null;
            },
            async update({ where, data }) {
                const user = state.users.find((u) => u.id === where.id);
                if (!user) {
                    throw Object.assign(new Error("Record not found"), {
                        name: "PrismaClientKnownRequestError",
                        code: "P2025",
                    });
                }
                Object.assign(user, data, { updatedAt: new Date() });
                return user;
            },
        },
        session: {
            async create({ data }) {
                if (state.sessions.some((s) => s.tokenHash === data.tokenHash)) {
                    throw Object.assign(new Error("Unique violation"), {
                        name: "PrismaClientKnownRequestError",
                        code: "P2002",
                    });
                }
                const record = {
                    id: nextId("session"),
                    revokedAt: null,
                    replacedByTokenHash: null,
                    userAgent: null,
                    ipAddress: null,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    ...data,
                };
                state.sessions.push(record);
                return record;
            },
            async findUnique({ where }) {
                return state.sessions.find((s) => s.tokenHash === where.tokenHash) || null;
            },
            async updateMany({ where, data }) {
                const matches = state.sessions.filter(
                    (s) =>
                        (where.id === undefined || s.id === where.id) &&
                        (where.userId === undefined || s.userId === where.userId) &&
                        (where.familyId === undefined || s.familyId === where.familyId) &&
                        (where.tokenHash === undefined || s.tokenHash === where.tokenHash) &&
                        (where.revokedAt === undefined || s.revokedAt === where.revokedAt) &&
                        (where.replacedByTokenHash === undefined ||
                            s.replacedByTokenHash === where.replacedByTokenHash)
                );
                for (const session of matches) {
                    Object.assign(session, data, { updatedAt: new Date() });
                }
                return { count: matches.length };
            },
        },
    };

    return client;
}

const prismaPath = path.resolve(__dirname, "../src/config/prisma.js");
const mockPrisma = createInMemoryPrisma();
require.cache[prismaPath] = {
    id: prismaPath,
    filename: prismaPath,
    loaded: true,
    exports: mockPrisma,
};

// Also add $queryRaw support to mockPrisma for Archive DLQ replay tests
mockPrisma.$queryRaw = async (strings, ...values) => {
    const sql = strings.join(" ");
    if (sql.includes('FROM "DeadLetterJob"') && sql.includes("FOR UPDATE")) {
        const id = values[0];
        const row = mockPrisma._state.dlq.find((d) => d.id === id);
        return row ? [row] : [];
    }
    if (sql.includes('UPDATE "Job"') && sql.includes("attempts = 0")) {
        const id = values[0];
        const job = mockPrisma._state.jobs.find((j) => j.id === id);
        if (job) {
            job.status = "PENDING";
            job.attempts = 0;
            job.nextRunAt = new Date();
            job.workerId = null;
            job.lockedAt = null;
            job.leaseExpiresAt = null;
            job.updatedAt = new Date();
        }
        return job ? [job] : [];
    }
    if (sql.includes('UPDATE "DeadLetterJob"') && sql.includes('"replayedAt" =')) {
        const id = values[0];
        const dlq = mockPrisma._state.dlq.find((d) => d.id === id);
        if (dlq) {
            dlq.replayedAt = new Date();
        }
        return dlq ? [dlq] : [];
    }
    if (sql.includes("AVG(EXTRACT(EPOCH")) {
        return [{ avg_ms: 0, cnt: 0 }];
    }
    if (sql.includes("AS db_now")) {
        return [{ db_now: new Date() }];
    }
    throw new Error(`Unexpected $queryRaw in api-modules.test.js: ${sql}`);
};

const app = require("../src/app");
const { generateAccessToken } = require("../src/config/jwt");

// Workers, DLQ and metrics are ADMIN-only since Phase 4.
const adminToken = generateAccessToken({ id: "admin-1", role: "ADMIN" });

let server;
let baseUrl;

test.before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
    await new Promise((resolve) => server.close(resolve));
});

test.beforeEach(() => {
    mockPrisma.reset();
});

async function request(method, urlPath, { token, body } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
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
    return { status: res.status, headers: res.headers, body: json };
}

test("GET / responds immediately and unknown routes return 404", async () => {
    const root = await request("GET", "/");
    assert.equal(root.status, 200);
    assert.equal(root.body.success, true);

    const missing = await request("GET", "/api/does-not-exist");
    assert.equal(missing.status, 404);
    assert.equal(missing.body.success, false);
});

test("Jobs API validates input, prevents raw field injection, and retries FAILED jobs atomically", async () => {
    const token = generateAccessToken({ id: "user-1", role: "DEVELOPER" });

    // Invalid job fails with 400
    const bad = await request("POST", "/api/jobs", {
        token,
        body: { jobName: "", payload: {} },
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.success, false);

    // Extra privileged fields are stripped (validation bypass fixed)
    const created = await request("POST", "/api/jobs", {
        token,
        body: {
            jobName: "send-invoice",
            payload: { invoiceId: 42 },
            priority: 10,
            maxAttempts: 5,
            status: "COMPLETED",
            attempts: 99,
        },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.data.status, "PENDING");
    assert.equal(created.body.data.attempts, 0);
    assert.equal(created.body.data.priority, 10);
    assert.equal(created.body.data.maxAttempts, 5);

    // Unsafe old status route is gone (404)
    const oldRoute = await request("PATCH", `/api/jobs/${created.body.data.id}/status`, {
        token,
        body: { status: "COMPLETED" },
    });
    assert.equal(oldRoute.status, 404);

    // Cannot retry PENDING job -> 409
    const retryPending = await request("PATCH", `/api/jobs/${created.body.data.id}/retry`, {
        token,
    });
    assert.equal(retryPending.status, 409);

    // Missing job -> 404
    const missingGet = await request("GET", "/api/jobs/nonexistent", { token });
    assert.equal(missingGet.status, 404);
    const missingRetry = await request("PATCH", "/api/jobs/nonexistent/retry", { token });
    assert.equal(missingRetry.status, 404);

    // Mark FAILED in DB and retry -> transitions to PENDING with attempts=0
    const failedJob = await mockPrisma.job.create({
        data: {
            jobName: "failed-task",
            payload: { step: 1 },
            status: "FAILED",
            attempts: 3,
            maxAttempts: 3,
            createdById: "user-1",
        },
    });
    const retried = await request("PATCH", `/api/jobs/${failedJob.id}/retry`, { token });
    assert.equal(retried.status, 200);
    assert.equal(retried.body.data.status, "PENDING");
    assert.equal(retried.body.data.attempts, 0);
});

test("Users module fixes prisma.user, schema import, bcrypt, and removes duplicate auth profile routes", async () => {
    const hashedPassword = await bcrypt.hash("OldPassword123", 10);
    const user = await mockPrisma.user.create({
        data: {
            name: "Parth",
            email: "parth@example.com",
            password: hashedPassword,
        },
    });
    const token = generateAccessToken({ id: user.id, role: user.role });

    // GET /api/users/me works
    const me = await request("GET", "/api/users/me", { token });
    assert.equal(me.status, 200);
    assert.equal(me.body.data.email, "parth@example.com");

    // Duplicate auth routes removed
    const dupProfile = await request("GET", "/api/auth/profile", { token });
    assert.equal(dupProfile.status, 404);

    // PATCH /api/users/me works
    const updated = await request("PATCH", "/api/users/me", {
        token,
        body: { name: "Parth Updated" },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.name, "Parth Updated");

    // Password change rejects < 8 chars and accepts >= 8 chars
    const shortPw = await request("PATCH", "/api/users/change-password", {
        token,
        body: { currentPassword: "OldPassword123", newPassword: "short" },
    });
    assert.equal(shortPw.status, 400);

    // An active session exists before the password change
    await mockPrisma.session.create({
        data: {
            userId: user.id,
            tokenHash: "a".repeat(64),
            familyId: "family-1",
            expiresAt: new Date(Date.now() + 60000),
        },
    });

    const changedPw = await request("PATCH", "/api/users/change-password", {
        token,
        body: {
            currentPassword: "OldPassword123",
            newPassword: "NewLongPassword123!",
        },
    });
    assert.equal(changedPw.status, 200);
    assert.equal(changedPw.body.success, true);

    const updatedUser = await mockPrisma.user.findUnique({ where: { id: user.id } });
    assert.equal(await bcrypt.compare("NewLongPassword123!", updatedUser.password), true);
    assert.equal(updatedUser.refreshToken, null);
    // Password change revokes every active session for the user
    assert.ok(mockPrisma._state.sessions.every((s) => s.revokedAt instanceof Date));
});

test("Auth login returns 401 for unknown email and sets SameSite=Strict cookie", async () => {
    const unknownLogin = await request("POST", "/api/auth/login", {
        body: { email: "nobody@example.com", password: "password123" },
    });
    assert.equal(unknownLogin.status, 401);

    const reg = await request("POST", "/api/auth/register", {
        body: {
            name: "Tester",
            email: "Tester@Example.com",
            password: "Password123",
        },
    });
    assert.equal(reg.status, 201);
    const setCookie = reg.headers.get("set-cookie");
    assert.ok(setCookie.includes("HttpOnly"));
    assert.ok(setCookie.includes("SameSite=Strict"));
    assert.ok(setCookie.includes("Max-Age=604800"));

    // Only a hash of the refresh token is persisted, never the raw token
    const rawRefreshToken = /refreshToken=([^;]+)/.exec(setCookie)[1];
    assert.equal(mockPrisma._state.sessions.length, 1);
    assert.notEqual(mockPrisma._state.sessions[0].tokenHash, rawRefreshToken);
    assert.match(mockPrisma._state.sessions[0].tokenHash, /^[0-9a-f]{64}$/);
});

test("Metrics endpoint reflects Archive DLQ counts without double-counting", async () => {
    await mockPrisma.job.create({
        data: { jobName: "j1", payload: {}, status: "PENDING" },
    });
    await mockPrisma.job.create({
        data: { jobName: "j2", payload: {}, status: "COMPLETED" },
    });
    const failedJob = await mockPrisma.job.create({
        data: { jobName: "j3", payload: {}, status: "FAILED", attempts: 3 },
    });
    mockPrisma._state.dlq.push({
        id: "dlq-1",
        originalJobId: failedJob.id,
        jobName: "j3",
        payload: {},
        priority: 0,
        attempts: 3,
        maxAttempts: 3,
        failureReason: "Boom",
        failedAt: new Date(),
        replayedAt: null,
    });
    mockPrisma._state.workers.push({
        id: "w-1",
        workerName: "worker-1",
        status: "ACTIVE",
        lastHeartBeat: new Date(),
    });

    const res = await request("GET", "/api/metrics", { token: adminToken });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.jobs, {
        total: 3,
        pending: 1,
        processing: 0,
        completed: 1,
        failed: 1,
    });
    assert.deepEqual(res.body.data.workers, {
        active: 1,
        inactive: 0,
    });
    assert.deepEqual(res.body.data.dlq, {
        total: 1,
    });
    assert.equal(res.body.data.pendingJobs, 1);
    assert.equal(res.body.data.activeDlqCount, 1);
    assert.equal(res.body.data.activeWorkers, 1);
    assert.equal(res.body.data.staleWorkers, 0);
});

test("DLQ uses PATCH /:id/replay, preserves archive with replayedAt, and rejects duplicate replay with 409", async () => {
    const origJob = await mockPrisma.job.create({
        data: {
            jobName: "email-job",
            payload: { to: "x@y.com" },
            status: "FAILED",
            priority: 2,
            attempts: 3,
            maxAttempts: 3,
            totalAttempts: 3,
        },
    });
    mockPrisma._state.dlq.push({
        id: "dlq-1",
        originalJobId: origJob.id,
        jobName: "email-job",
        payload: { to: "x@y.com" },
        priority: 2,
        attempts: 3,
        maxAttempts: 3,
        failureReason: "Timeout",
        failedAt: new Date(),
        replayedAt: null,
    });

    // Old POST method returns 404
    const wrongMethod = await request("POST", "/api/dlq/dlq-1/replay", { token: adminToken });
    assert.equal(wrongMethod.status, 404);

    // Missing DLQ ID returns 404
    const missingReplay = await request("PATCH", "/api/dlq/missing/replay", { token: adminToken });
    assert.equal(missingReplay.status, 404);

    const missingDelete = await request("DELETE", "/api/dlq/missing", { token: adminToken });
    assert.equal(missingDelete.status, 404);

    // Valid PATCH replay resets original Job (preserving ID) and marks replayedAt without deleting DLQ row
    const replay = await request("PATCH", "/api/dlq/dlq-1/replay", { token: adminToken });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.success, true);
    assert.equal(replay.body.data.id, origJob.id);
    assert.equal(replay.body.data.status, "PENDING");
    assert.equal(replay.body.data.attempts, 0);
    assert.equal(replay.body.data.priority, 2);
    assert.equal(mockPrisma._state.dlq.length, 1);
    assert.ok(mockPrisma._state.dlq[0].replayedAt instanceof Date);
    assert.equal(mockPrisma._state.jobs.length, 1);

    // Replaying an already-replayed DLQ entry returns 409 Conflict
    const secondReplay = await request("PATCH", "/api/dlq/dlq-1/replay", { token: adminToken });
    assert.equal(secondReplay.status, 409);
});

test("Workers GET /:id returns 404 when worker does not exist", async () => {
    const res = await request("GET", "/api/workers/missing-worker", { token: adminToken });
    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
});
