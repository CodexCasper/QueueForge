const { ZodError } = require("zod");
const { Prisma } = require("@prisma/client");
const { createLogger } = require("../utils/logger");

const logger = createLogger("api");

const errorHandler = (err, req, res, next) => {
    if (res.headersSent) {
        return next(err);
    }

    if (err instanceof ZodError) {
        return res.status(400).json({
            success: false,
            message: err.issues?.[0]?.message || "Validation failed",
        });
    }

    if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
        return res.status(400).json({
            success: false,
            message: "Invalid JSON payload",
        });
    }

    if (
        err instanceof Prisma.PrismaClientKnownRequestError ||
        err?.name === "PrismaClientKnownRequestError"
    ) {
        const driverCode = err.meta?.driverAdapterError?.cause?.originalCode;

        if (err.code === "P2002" || driverCode === "23505") {
            return res.status(409).json({
                success: false,
                message: "Resource already exists",
            });
        }

        if (err.code === "P2025") {
            return res.status(404).json({
                success: false,
                message: "Resource not found",
            });
        }

        if (
            err.code === "P2003" ||
            err.code === "P2023" ||
            driverCode === "23001" ||
            driverCode === "23503"
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid reference or identifier",
            });
        }
    }

    const statusCode = err.statusCode || 500;

    if (statusCode >= 500) {
        logger.error("unhandled_error", err.message || "Unhandled error", {
            requestId: req?.requestId || null,
            method: req?.method || null,
            path: req?.originalUrl || null,
            statusCode,
            stack: err.stack,
        });
    }

    const message =
        statusCode >= 500 && !err.statusCode
            ? "Internal Server Error"
            : err.message || "Internal Server Error";

    return res.status(statusCode).json({
        success: false,
        message,
    });
};

module.exports = errorHandler;