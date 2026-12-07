const { z } = require("zod");

const createJobSchema = z.object({
    jobName: z
        .string()
        .trim()
        .min(1, "Job Name is required")
        .max(100, "Job Name is too long"),

    payload: z.object({}).passthrough(),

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
};