const crypto = require("node:crypto");
const { createLogger } = require("../utils/logger");

const apiLogger = createLogger("api");

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

const sanitizeRequestId = (raw) => {
    if (typeof raw !== "string") {
        return null;
    }
    const trimmed = raw.trim();
    return SAFE_REQUEST_ID_RE.test(trimmed) ? trimmed : null;
};

const requestIdMiddleware = (req, res, next) => {
    const requestId =
        sanitizeRequestId(req.get("x-request-id")) || crypto.randomUUID();
    const startNs = process.hrtime.bigint();

    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);

    res.on("finish", () => {
        const durationMs =
            Math.round(Number(process.hrtime.bigint() - startNs) / 1e4) / 100;
        const level =
            res.statusCode >= 500
                ? "error"
                : res.statusCode >= 400
                  ? "warn"
                  : "info";

        apiLogger[level]("http_request_completed", "HTTP request completed", {
            requestId,
            method: req.method,
            path: req.originalUrl,
            statusCode: res.statusCode,
            durationMs,
            userId: req.user?.id || null,
        });
    });

    next();
};

module.exports = requestIdMiddleware;
