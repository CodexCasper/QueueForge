const DEFAULT_CORS_ORIGIN = "http://localhost:5173";

/**
 * Parses CORS_ORIGIN (comma-separated list) into an explicit allow-list.
 * Wildcards are ignored on purpose: browsers reject "*" together with credentials,
 * and this API uses a credentialed refresh cookie.
 */
const getAllowedOrigins = () => {
    const origins = (process.env.CORS_ORIGIN || DEFAULT_CORS_ORIGIN)
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => origin && origin !== "*");

    return origins.length > 0 ? origins : [DEFAULT_CORS_ORIGIN];
};

const getCorsOptions = () => ({
    origin: getAllowedOrigins(),
    credentials: true,
});

module.exports = {
    getCorsOptions,
    getAllowedOrigins,
};
