require("dotenv").config();

const bcrypt = require("bcrypt");
const prisma = require("../config/prisma");

const seedAdmin = async () => {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    const name = process.env.ADMIN_NAME?.trim();

    const missing = [];
    if (!name) missing.push("ADMIN_NAME");
    if (!email) missing.push("ADMIN_EMAIL");
    if (!password) missing.push("ADMIN_PASSWORD");

    if (missing.length > 0) {
        console.error(
            `Missing required environment variable(s) for seed:admin: ${missing.join(", ")}`
        );
        process.exitCode = 1;
        return;
    }

    if (password.length < 8) {
        console.error("ADMIN_PASSWORD must be at least 8 characters long.");
        process.exitCode = 1;
        return;
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const admin = await prisma.user.upsert({
        where: { email },
        update: {
            name,
            password: hashedPassword,
            role: "ADMIN",
        },
        create: {
            name,
            email,
            password: hashedPassword,
            role: "ADMIN",
        },
        select: {
            id: true,
            name: true,
            email: true,
            role: true,
        },
    });

    console.log(`Admin user ready: ${admin.email} (${admin.id})`);
};

seedAdmin()
    .catch((error) => {
        console.error("Failed to seed admin user:", error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
