const { z } = require("zod");

const updateProfileSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1, "Name is too short")
            .max(100, "Name is too long")
            .optional(),

        email: z
            .string()
            .trim()
            .toLowerCase()
            .email("Invalid Email")
            .optional(),
    })
    .refine(
        (data) => data.name !== undefined || data.email !== undefined,
        { message: "At least one field (name or email) must be provided" }
    );

const changePasswordSchema = z.object({
    currentPassword: z
        .string()
        .min(1, "Current password is required"),

    newPassword: z
        .string()
        .min(8, "New password must be at least 8 characters long")
        .max(100, "Password length cannot exceed 100 characters"),
});

module.exports = {
    updateProfileSchema,
    changePasswordSchema,
};

