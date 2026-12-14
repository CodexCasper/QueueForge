const prisma = require("../../config/prisma");

const create = async (userData) => {
    return prisma.user.create({
        data: userData,
    });
};

const findByEmail = async (email) => {
    return prisma.user.findUnique({
        where: { email },
    });
};

const findById = async (id) => {
    return prisma.user.findUnique({
        where: { id },
    });
};

/**
 * Persists a new session. Only the SHA-256 hash of the refresh token is stored.
 *
 * @param {Object} data - Session fields (userId, tokenHash, familyId, expiresAt, ...).
 * @returns {Promise<Object>} The created session.
 */
const createSession = async (data) => {
    return prisma.session.create({ data });
};

const findSessionByTokenHash = async (tokenHash) => {
    return prisma.session.findUnique({
        where: { tokenHash },
    });
};

/**
 * Atomically rotates a session: marks the current one revoked/replaced and creates
 * its successor in the same family, in a single transaction.
 *
 * The update is a compare-and-set (`revokedAt: null, replacedByTokenHash: null`), so
 * if two requests present the same refresh token concurrently only one can win.
 *
 * @param {string} currentSessionId - Session being rotated.
 * @param {Object} successorData - Fields for the successor session (includes tokenHash).
 * @returns {Promise<Object|null>} The successor session, or null if the current session
 *   was already rotated/revoked (i.e. token reuse).
 */
const rotateSession = async (currentSessionId, successorData) => {
    return prisma.$transaction(async (tx) => {
        const updated = await tx.session.updateMany({
            where: {
                id: currentSessionId,
                revokedAt: null,
                replacedByTokenHash: null,
            },
            data: {
                revokedAt: new Date(),
                replacedByTokenHash: successorData.tokenHash,
            },
        });

        if (updated.count === 0) {
            return null;
        }

        return tx.session.create({ data: successorData });
    });
};

/**
 * Revokes every still-active session in a rotation family.
 * @returns {Promise<number>} Number of sessions revoked.
 */
const revokeSessionFamily = async (familyId) => {
    const result = await prisma.session.updateMany({
        where: { familyId, revokedAt: null },
        data: { revokedAt: new Date() },
    });
    return result.count;
};

/**
 * Revokes the session matching a token hash, if it is still active.
 * @returns {Promise<number>} Number of sessions revoked (0 or 1).
 */
const revokeSessionByTokenHash = async (tokenHash) => {
    const result = await prisma.session.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: new Date() },
    });
    return result.count;
};

/**
 * Deletes expired sessions and stale revoked sessions past the reuse-detection retention window.
 * Keeping recently revoked rows prevents attackers from replaying rotated tokens unnoticed.
 *
 * @param {number} [revokedRetentionMs=604800000] - How long revoked rows remain for reuse checks (default 7d).
 * @returns {Promise<number>} Deleted session count.
 */
const pruneExpiredSessions = async (revokedRetentionMs = 7 * 24 * 60 * 60 * 1000) => {
    if (typeof prisma.session?.deleteMany !== "function") {
        return 0;
    }
    const now = new Date();
    const revokedCutoff = new Date(now.getTime() - revokedRetentionMs);
    const result = await prisma.session.deleteMany({
        where: {
            OR: [
                { expiresAt: { lt: now } },
                { revokedAt: { lt: revokedCutoff } },
            ],
        },
    });
    return result.count;
};

module.exports = {
    create,
    findByEmail,
    findById,
    createSession,
    findSessionByTokenHash,
    rotateSession,
    revokeSessionFamily,
    revokeSessionByTokenHash,
    pruneExpiredSessions,
};
