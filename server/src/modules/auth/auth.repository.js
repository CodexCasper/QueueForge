    const prisma = require("../../config/prisma");

    const create = async (userData) => {
        return prisma.user.create({
            data: userData,
        });
    };

    const findByEmail = async (email) => {
        return prisma.user.findUnique({
            where: {
                email,
            },
        });
    };

    const findById = async (id) => {
        return prisma.user.findUnique({
            where: {
                id,
            },
        });
    };

    const updateRefreshToken = async (id, refreshToken) => {
        return prisma.user.update({
            where: {
                id,
            },
            data: {
                refreshToken,
            },
        });
    };

    module.exports = {
        create,
        findByEmail,
        findById,
        updateRefreshToken,
    };