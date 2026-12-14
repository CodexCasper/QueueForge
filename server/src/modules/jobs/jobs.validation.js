const { z } = require("zod");

const MAX_PAYLOAD_DEPTH = 8;
const FORBIDDEN_PAYLOAD_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const isPlainObject = (val) => {
    if (val === null || typeof val !== "object" || Array.isArray(val)) {
        return false;
    }
    const proto = Object.getPrototypeOf(val);
    return proto === Object.prototype || proto === null;
};

const inspectPayloadValue = (value, depth = 1) => {
    if (value === null || typeof value !== "object") {
        return null;
    }

    if (depth > MAX_PAYLOAD_DEPTH) {
        return `Payload nesting exceeds maximum depth of ${MAX_PAYLOAD_DEPTH}`;
    }

    if (Array.isArray(value)) {
        for (const item of value) {
            const err = inspectPayloadValue(item, depth + 1);
            if (err) {
                return err;
            }
        }
        return null;
    }

    for (const key of Object.getOwnPropertyNames(value)) {
        if (FORBIDDEN_PAYLOAD_KEYS.has(key)) {
            return `Payload contains forbidden key "${key}"`;
        }
        const err = inspectPayloadValue(value[key], depth + 1);
        if (err) {
            return err;
        }
    }

    return null;
};

const payloadSchema = z.any().superRefine((val, ctx) => {
    if (!isPlainObject(val)) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Payload must be a plain JSON object",
        });
        return;
    }

    const err = inspectPayloadValue(val, 1);
    if (err) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: err,
        });
    }
});

const createJobSchema = z.object({
    jobName: z
        .string()
        .trim()
        .min(1, "Job Name is required")
        .max(100, "Job Name is too long"),

    payload: payloadSchema,

    priority: z
        .number()
        .int("Priority must be an integer")
        .min(-100, "Priority must be at least -100")
        .max(100, "Priority cannot exceed 100")
        .optional(),

    maxAttempts: z
        .number()
        .int("maxAttempts must be an integer")
        .min(1, "maxAttempts must be at least 1")
        .max(20, "maxAttempts cannot exceed 20")
        .optional(),
});

module.exports = {
    createJobSchema,
    MAX_PAYLOAD_DEPTH,
    FORBIDDEN_PAYLOAD_KEYS,
};
