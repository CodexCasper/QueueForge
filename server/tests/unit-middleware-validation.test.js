const test = require("node:test");
const assert = require("node:assert/strict");
const { z, ZodError } = require("zod");

const ApiError = require("../src/utils/ApiError");
const errorHandler = require("../src/middleware/error.middleware");
const authenticate = require("../src/middleware/auth.middleware");
const { generateAccessToken } = require("../src/config/jwt");
const { createJobSchema } = require("../src/modules/jobs/jobs.validation");
const {
    updateProfileSchema,
    changePasswordSchema,
} = require("../src/modules/users/user.validation");
const { registerSchema, loginSchema } = require("../src/modules/auth/auth.validation");

process.env.JWT_ACCESS_SECRET = "test-access-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
process.env.JWT_ACCESS_EXPIRES_IN = "15m";
process.env.JWT_REFRESH_EXPIRES_IN = "7d";

function createMockRes() {
    const res = {
        statusCode: 200,
        body: null,
        headersSent: false,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            if (this.headersSent) {
                throw new Error("ERR_HTTP_HEADERS_SENT");
            }
            this.headersSent = true;
            this.body = payload;
            return this;
        },
    };
    return res;
}

test("errorHandler handles ZodError once without double response", () => {
    let zodErr;
    try {
        z.object({ name: z.string().min(3, "Too short") }).parse({ name: "a" });
    } catch (e) {
        zodErr = e;
    }
    assert.ok(zodErr instanceof ZodError);

    const res = createMockRes();
    errorHandler(zodErr, {}, res, () => {});
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body, { success: false, message: "Too short" });
});

test("errorHandler maps Prisma P2002, P2025, P2003 and ApiError", () => {
    const p2002 = Object.assign(new Error("Unique failed"), {
        name: "PrismaClientKnownRequestError",
        code: "P2002",
    });
    const res1 = createMockRes();
    errorHandler(p2002, {}, res1, () => {});
    assert.equal(res1.statusCode, 409);

    const p2025 = Object.assign(new Error("Not found"), {
        name: "PrismaClientKnownRequestError",
        code: "P2025",
    });
    const res2 = createMockRes();
    errorHandler(p2025, {}, res2, () => {});
    assert.equal(res2.statusCode, 404);

    const p2003 = Object.assign(new Error("FK failed"), {
        name: "PrismaClientKnownRequestError",
        code: "P2003",
    });
    const res3 = createMockRes();
    errorHandler(p2003, {}, res3, () => {});
    assert.equal(res3.statusCode, 400);

    const apiErr = new ApiError(403, "Forbidden");
    const res4 = createMockRes();
    errorHandler(apiErr, {}, res4, () => {});
    assert.equal(res4.statusCode, 403);
    assert.deepEqual(res4.body, { success: false, message: "Forbidden" });
});

test("errorHandler hides internal message on unexpected 500 errors", () => {
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
        const res = createMockRes();
        errorHandler(new Error("DB password leak"), {}, res, () => {});
        assert.equal(res.statusCode, 500);
        assert.deepEqual(res.body, {
            success: false,
            message: "Internal Server Error",
        });
    } finally {
        console.error = originalConsoleError;
    }
});

test("authenticate middleware rejects missing/invalid tokens and accepts valid token", () => {
    let errMissing;
    authenticate({ headers: {} }, {}, (err) => {
        errMissing = err;
    });
    assert.equal(errMissing.statusCode, 401);

    let errInvalid;
    authenticate(
        { headers: { authorization: "Bearer invalid.token.here" } },
        {},
        (err) => {
            errInvalid = err;
        }
    );
    assert.equal(errInvalid.statusCode, 401);

    const token = generateAccessToken({ id: "user-1", role: "DEVELOPER" });
    const req = { headers: { authorization: `Bearer ${token}` } };
    let nextArg = "not-called";
    authenticate(req, {}, (err) => {
        nextArg = err;
    });
    assert.equal(nextArg, undefined);
    assert.deepEqual(req.user, { id: "user-1", role: "DEVELOPER" });
});

test("Zod schemas validate jobs, users, and auth inputs accurately", () => {
    const parsedJob = createJobSchema.parse({
        jobName: "  send-email  ",
        payload: { to: "a@b.com" },
        priority: 5,
        maxAttempts: 4,
        status: "COMPLETED",
        attempts: 99,
    });
    assert.deepEqual(parsedJob, {
        jobName: "send-email",
        payload: { to: "a@b.com" },
        priority: 5,
        maxAttempts: 4,
    });

    assert.throws(() =>
        createJobSchema.parse({ jobName: "x", payload: {}, priority: 1.5 })
    );
    assert.throws(() =>
        createJobSchema.parse({ jobName: "x", payload: {}, maxAttempts: 0 })
    );

    assert.throws(() =>
        changePasswordSchema.parse({ currentPassword: "old", newPassword: "short" })
    );
    const validPw = changePasswordSchema.parse({
        currentPassword: "oldPassword",
        newPassword: "longEnoughPassword123",
    });
    assert.equal(validPw.newPassword, "longEnoughPassword123");

    assert.throws(() => updateProfileSchema.parse({}));
    const validProfile = updateProfileSchema.parse({ email: " Test@Example.COM " });
    assert.equal(validProfile.email, "test@example.com");

    const reg = registerSchema.parse({
        name: "Alice",
        email: " Alice@Example.com ",
        password: "password123",
    });
    assert.equal(reg.email, "alice@example.com");

    const log = loginSchema.parse({
        email: " ALICE@EXAMPLE.COM ",
        password: "secret",
    });
    assert.equal(log.email, "alice@example.com");
});
