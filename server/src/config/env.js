const MIN_PROD_SECRET_LENGTH = 32;
const DEFAULT_DB_POOL_MAX = 10;
const MIN_DB_POOL_MAX = 1;
const MAX_DB_POOL_MAX = 100;

const PLACEHOLDER_PREFIXES = ["change_me_", "replace_with_"];
const DEFAULT_CORS_ORIGIN = "http://localhost:5173";
const VERCEL_ORIGIN_REGEX = /^https:\/\/queue-forge(?:-[a-z0-9-]+)?\.vercel\.app$/;

const normalizeOrigin = (origin) => origin.trim().replace(/\/+$/, "");

const getCorsOrigins = () => {
    const combined = [process.env.CORS_ORIGINS, process.env.CORS_ORIGIN]
        .filter((value) => typeof value === "string" && value.trim().length > 0)
        .join(",");

    const origins = combined
        .split(",")
        .map(normalizeOrigin)
        .filter((origin) => origin && origin !== "*");

    const unique = Array.from(new Set(origins));
    return unique.length > 0 ? unique : [DEFAULT_CORS_ORIGIN];
};

const isAllowedCorsOrigin = (origin) => {
    if (!origin) {
        return true;
    }
    const normalized = normalizeOrigin(String(origin));
    if (!normalized || normalized === "*") {
        return false;
    }
    return (
        getCorsOrigins().includes(normalized) ||
        VERCEL_ORIGIN_REGEX.test(normalized)
    );
};

const getAccessSecret = () =>
    process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET || "";

const getRefreshSecret = () => process.env.JWT_REFRESH_SECRET || "";

const isPlaceholderSecret = (secret) => {
    const normalized = secret.trim().toLowerCase();
    return PLACEHOLDER_PREFIXES.some((prefix) => normalized.startsWith(prefix));
};

const assertJwtSecrets = () => {
    const accessSecret = getAccessSecret();
    const refreshSecret = getRefreshSecret();

    if (!accessSecret) {
        throw new Error(
            "Missing required environment variable: JWT_ACCESS_SECRET (or JWT_SECRET)"
        );
    }

    if (!refreshSecret) {
        throw new Error(
            "Missing required environment variable: JWT_REFRESH_SECRET"
        );
    }

    if (accessSecret === refreshSecret) {
        throw new Error(
            "JWT_ACCESS_SECRET (or JWT_SECRET) and JWT_REFRESH_SECRET must be distinct"
        );
    }

    if (process.env.NODE_ENV === "production") {
        if (
            accessSecret.length < MIN_PROD_SECRET_LENGTH ||
            isPlaceholderSecret(accessSecret)
        ) {
            throw new Error(
                `JWT_ACCESS_SECRET must be at least ${MIN_PROD_SECRET_LENGTH} non-placeholder characters in production`
            );
        }

        if (
            refreshSecret.length < MIN_PROD_SECRET_LENGTH ||
            isPlaceholderSecret(refreshSecret)
        ) {
            throw new Error(
                `JWT_REFRESH_SECRET must be at least ${MIN_PROD_SECRET_LENGTH} non-placeholder characters in production`
            );
        }
    }

    return { accessSecret, refreshSecret };
};

const getDbPoolMax = () => {
    const parsed = Number.parseInt(process.env.DB_POOL_MAX, 10);
    if (!Number.isFinite(parsed) || parsed < MIN_DB_POOL_MAX) {
        return DEFAULT_DB_POOL_MAX;
    }
    return Math.min(MAX_DB_POOL_MAX, parsed);
};

const validateServerEnv = ({ requireJwt = true, requireDb = true } = {}) => {
    if (requireDb && !process.env.DATABASE_URL?.trim()) {
        throw new Error("Missing required environment variable: DATABASE_URL");
    }

    if (requireJwt) {
        assertJwtSecrets();
    }
};

module.exports = {
    getAccessSecret,
    getRefreshSecret,
    assertJwtSecrets,
    getDbPoolMax,
    validateServerEnv,
    getCorsOrigins,
    isAllowedCorsOrigin,
    VERCEL_ORIGIN_REGEX,
    MIN_PROD_SECRET_LENGTH,
    DEFAULT_DB_POOL_MAX,
};
