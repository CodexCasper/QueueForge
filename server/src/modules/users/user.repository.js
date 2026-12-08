const prisma = require("../../config/prisma");

/**
 * @function findById
 * @description Finds a user by their unique ID.
 * @param {string} id - The unique ID of the user.
 * @returns {Promise<Object|null>} The user object if found, otherwise null.
 * @access private
 */
const findById = async(id) => {

    return prisma.user.findUnique({
        where:{
            id,
        },
    });
};

const findByEmail = async (email) => {
    return prisma.user.findUnique({
        where: {
            email,
        },
    });
};

/**
 * @function updateProfile
 * @description Updates a user's profile fields.
 * @param {string} id - The unique ID of the user.
 * @param {Object} data - The profile fields to update.
 * @returns {Promise<Object>} The updated user object.
 * @access private
 */
const updateProfile = async(id , data) => {

    return prisma.user.update({
        where:{
            id,
        },
        data: data,
    });
};

/**
 * @function updatePassword
 * @description Updates the password of a user.
 * @param {string} id - The unique ID of the user.
 * @param {string} password - The new hashed password.
 * @returns {Promise<Object>} The updated user object.
 * @access private
 */
const updatePassword = async(id , password) => {

    return prisma.user.update({
        where:{
            id,
        },
        data: {
            password,
        },
    });
};


/**
 * @function updatePasswordAndRevokeSessions
 * @description Atomically sets a new password hash and revokes every active session
 * for the user, so any previously issued refresh token stops working immediately.
 * @param {string} id - The unique ID of the user.
 * @param {string} password - The new hashed password.
 * @returns {Promise<void>}
 * @access private
 */
const updatePasswordAndRevokeSessions = async (id, password) => {

    await prisma.$transaction(async (tx) => {
        await tx.user.update({
            where: { id },
            data: { password },
        });

        await tx.session.updateMany({
            where: { userId: id, revokedAt: null },
            data: { revokedAt: new Date() },
        });
    });
};

module.exports = {
    updatePassword,
    updatePasswordAndRevokeSessions,
    updateProfile,
    findById,
    findByEmail,
};