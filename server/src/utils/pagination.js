const { z } = require("zod");

const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 500;

const limitSchema = z.coerce
    .number()
    .int("limit must be an integer")
    .min(1, "limit must be at least 1")
    .max(MAX_LIST_LIMIT, `limit cannot exceed ${MAX_LIST_LIMIT}`);

const parseLimitQuery = (rawLimit, defaultLimit = DEFAULT_LIST_LIMIT) => {
    if (rawLimit === undefined || rawLimit === null || rawLimit === "") {
        return defaultLimit;
    }

    return limitSchema.parse(rawLimit);
};

module.exports = {
    DEFAULT_LIST_LIMIT,
    MAX_LIST_LIMIT,
    parseLimitQuery,
};
