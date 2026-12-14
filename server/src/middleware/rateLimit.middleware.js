const { rateLimit } = require("express-rate-limit");
const ApiError = require("../utils/ApiError");

const parsePositiveInt = (value, fallback) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const buildLimiter = ({ windowMs, limit, message, skip }) =>
    rateLimit({
        windowMs,
        limit,
        skip,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        // Route through the shared error handler so 429s use the standard
        // { success: false, message } response shape.
        handler: (req, res, next) => next(new ApiError(429, message)),
    });

/**
 * Strict limiter for /api/auth (login, register, refresh, logout) to slow down
 * credential stuffing and token guessing. Defaults to 20 requests per 15 minutes per IP.
 * Configure with AUTH_RATE_LIMIT_MAX and AUTH_RATE_LIMIT_WINDOW_MS.
 */
const createAuthLimiter = (overrides = {}) =>
    buildLimiter({
        windowMs: parsePositiveInt(
            overrides.windowMs ?? process.env.AUTH_RATE_LIMIT_WINDOW_MS,
            15 * 60 * 1000
        ),
        limit: parsePositiveInt(
            overrides.limit ?? process.env.AUTH_RATE_LIMIT_MAX,
            20
        ),
        skip: overrides.skip,
        message: "Too many authentication attempts. Please try again later.",
    });

/**
 * General limiter for the rest of /api. Defaults to 300 requests per minute per IP.
 * Configure with API_RATE_LIMIT_MAX and API_RATE_LIMIT_WINDOW_MS.
 */
const createApiLimiter = (overrides = {}) =>
    buildLimiter({
        windowMs: parsePositiveInt(
            overrides.windowMs ?? process.env.API_RATE_LIMIT_WINDOW_MS,
            60 * 1000
        ),
        limit: parsePositiveInt(
            overrides.limit ?? process.env.API_RATE_LIMIT_MAX,
            300
        ),
        skip: overrides.skip,
        message: "Too many requests. Please try again later.",
    });

module.exports = {
    createAuthLimiter,
    createApiLimiter,
};
