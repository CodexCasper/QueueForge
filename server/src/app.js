const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");

const jobsRouter = require("./modules/jobs/jobs.routes");
const dlqRoutes = require("./modules/dlq/dlq.routes");
const workersRoutes = require("./modules/workers/workers.routes");
const metricsRoutes = require("./modules/metrics/metrics.routes");
const authRoutes = require("./modules/auth/auth.routes");
const userRoutes = require("./modules/users/user.routes");


const errorHandler = require("./middleware/error.middleware");
const requestIdMiddleware = require("./middleware/requestId.middleware");
const authenticate = require("./middleware/auth.middleware");
const authorize = require("./middleware/role.middleware");
const { getPrometheusMetrics } = require("./modules/metrics/metrics.controller");
const { createAuthLimiter, createApiLimiter } = require("./middleware/rateLimit.middleware");
const { isAllowedCorsOrigin } = require("./config/env");
const prisma = require("./config/prisma");
const ApiError = require("./utils/ApiError");

const app = express();

// Behind a reverse proxy, set TRUST_PROXY (e.g. 1) so rate limiting sees client IPs.
if (process.env.TRUST_PROXY) {
    const trustProxy = Number(process.env.TRUST_PROXY);
    app.set("trust proxy", Number.isNaN(trustProxy) ? process.env.TRUST_PROXY : trustProxy);
}

//Middlewares
app.use(helmet());
app.use(
    cors({
        origin: (origin, callback) => {
            callback(null, isAllowedCorsOrigin(origin));
        },
        credentials: true,
    })
);
app.use(express.json({ limit: "64kb" }));
app.use(cookieParser());
app.use(requestIdMiddleware);

const metricsAccess = (req, res, next) => {
    if (process.env.METRICS_PUBLIC === "true") {
        return next();
    }
    return authenticate(req, res, (err) => {
        if (err) {
            return next(err);
        }
        return authorize("ADMIN")(req, res, next);
    });
};

app.get("/metrics", metricsAccess, getPrometheusMetrics);

app.get("/", (req, res) => {
    res.status(200).json({
        success: true,
        message: "QueueForge API is running",
    });
});

app.get("/health", async (req, res) => {
    try {
        await prisma.$queryRaw`SELECT 1`;
        return res.status(200).json({
            success: true,
            status: "ok",
            database: "connected",
        });
    } catch (error) {
        return res.status(503).json({
            success: false,
            status: "degraded",
            database: "disconnected",
        });
    }
});

const openApiCandidates = [
    path.resolve(__dirname, "../../docs/openapi.yaml"),
    path.resolve(__dirname, "../docs/openapi.yaml"),
];

let cachedOpenApiSpec = null;

const getOpenApiSpec = async () => {
    if (cachedOpenApiSpec !== null) {
        return cachedOpenApiSpec;
    }
    for (const candidate of openApiCandidates) {
        try {
            cachedOpenApiSpec = await fs.promises.readFile(candidate, "utf8");
            return cachedOpenApiSpec;
        } catch (err) {
            if (err && err.code !== "ENOENT") {
                throw err;
            }
        }
    }
    return null;
};

app.get(["/openapi.yaml", "/api/docs/openapi.yaml"], async (req, res, next) => {
    try {
        const spec = await getOpenApiSpec();
        if (!spec) {
            return next(new ApiError(404, "OpenAPI specification not found"));
        }
        res.setHeader("Content-Type", "text/yaml; charset=utf-8");
        return res.status(200).send(spec);
    } catch (err) {
        return next(err);
    }
});

app.use(
    "/api",
    createApiLimiter({
        skip: (req) => req.path === "/auth" || req.path.startsWith("/auth/"),
    })
);
app.use("/api/auth", createAuthLimiter(), authRoutes);

app.use("/api/jobs" , jobsRouter);
app.use("/api/dlq" , dlqRoutes);
app.use("/api/workers" , workersRoutes);
app.use("/api/metrics" , metricsRoutes);
app.use("/api/users" , userRoutes);

app.use((req, res, next) => {
    next(new ApiError(404, `Route ${req.method} ${req.originalUrl} not found`));
});

app.use(errorHandler);

module.exports = app;