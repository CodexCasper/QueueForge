const LEVEL_WEIGHTS = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
    silent: 100,
};

const isRunningUnderTest = () =>
    process.env.NODE_ENV === "test" ||
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.execArgv.some((arg) => arg.includes("test")) ||
    process.argv.some((arg) => arg.includes("node:test"));

const getConfiguredLevel = () => {
    const raw = process.env.LOG_LEVEL?.trim().toLowerCase();
    if (raw && raw in LEVEL_WEIGHTS) {
        return raw;
    }
    return isRunningUnderTest() ? "silent" : "info";
};

const FORBIDDEN_META_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const serializeMeta = (meta) => {
    if (!meta || typeof meta !== "object") {
        return {};
    }
    const clean = Object.create(null);
    for (const key of Object.getOwnPropertyNames(meta)) {
        if (FORBIDDEN_META_KEYS.has(key)) {
            continue;
        }
        const value = meta[key];
        if (value instanceof Error) {
            clean[key] = value.message;
        } else if (value instanceof Date) {
            clean[key] = value.toISOString();
        } else if (value !== undefined) {
            clean[key] = value;
        }
    }
    return clean;
};

/**
 * Creates a dependency-free single-line JSON logger bound to a service name.
 *
 * @param {"api"|"worker"|string} [service="api"]
 */
const createLogger = (service = "api") => {
    const emit = (level, event, message, meta = {}) => {
        const configuredLevel = getConfiguredLevel();
        if (LEVEL_WEIGHTS[level] < LEVEL_WEIGHTS[configuredLevel]) {
            return;
        }

        const entry = {
            ...serializeMeta(meta),
            timestamp: new Date().toISOString(),
            level,
            service,
            event,
            message,
        };

        const line = `${JSON.stringify(entry)}\n`;
        if (level === "error") {
            process.stderr.write(line);
        } else {
            process.stdout.write(line);
        }
    };

    return {
        debug: (event, message, meta) => emit("debug", event, message, meta),
        info: (event, message, meta) => emit("info", event, message, meta),
        warn: (event, message, meta) => emit("warn", event, message, meta),
        error: (event, message, meta) => emit("error", event, message, meta),
    };
};

module.exports = {
    createLogger,
    logger: createLogger("api"),
};
