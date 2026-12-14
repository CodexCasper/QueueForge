const crypto = require("node:crypto");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const authRepository = require("./auth.repository");
const ApiError = require("../../utils/ApiError");
const hashToken = require("../../utils/tokenHash");

const {
    generateAccessToken,
    generateRefreshToken,
    verifyRefreshToken,
} = require("../../config/jwt");

const MAX_USER_AGENT_LENGTH = 255;
const SESSION_PRUNE_INTERVAL_MS = 60 * 1000;
let lastSessionPruneAt = 0;

const maybePruneExpiredSessions = async () => {
    const now = Date.now();
    if (now - lastSessionPruneAt < SESSION_PRUNE_INTERVAL_MS) {
        return;
    }
    lastSessionPruneAt = now;
    try {
        await authRepository.pruneExpiredSessions();
    } catch {
        // Non-critical housekeeping should never block authentication flows.
    }
};

const toPublicUser = (user) => ({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
});

/**
 * Issues an access token plus a refresh token and persists the session.
 * The raw refresh token is returned to the caller (for the cookie) but only its
 * SHA-256 hash is stored.
 *
 * @param {Object} user - User record.
 * @param {Object} meta - { userAgent, ipAddress } captured from the request.
 * @param {string} [familyId] - Rotation family; a new one is created when omitted.
 */
const issueSession = async (user, meta = {}, familyId = crypto.randomUUID()) => {
    const accessToken = generateAccessToken({ id: user.id, role: user.role });
    const refreshToken = generateRefreshToken({
        id: user.id,
        familyId,
        jti: crypto.randomUUID(),
    });

    const { exp } = jwt.decode(refreshToken);

    const sessionData = {
        userId: user.id,
        tokenHash: hashToken(refreshToken),
        familyId,
        userAgent: meta.userAgent
            ? String(meta.userAgent).slice(0, MAX_USER_AGENT_LENGTH)
            : null,
        ipAddress: meta.ipAddress || null,
        expiresAt: new Date(exp * 1000),
    };

    return { accessToken, refreshToken, sessionData };
};

const register = async ({ name, email, password }, meta = {}) => {
    const existingUser = await authRepository.findByEmail(email);

    if (existingUser) {
        throw new ApiError(409, "User Already Exists");
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await authRepository.create({
        name,
        email,
        password: hashedPassword,
    });

    const { accessToken, refreshToken, sessionData } = await issueSession(user, meta);
    await authRepository.createSession(sessionData);
    await maybePruneExpiredSessions();

    return {
        user: toPublicUser(user),
        accessToken,
        refreshToken,
    };
};

const login = async ({ email, password }, meta = {}) => {
    const user = await authRepository.findByEmail(email);

    if (!user) {
        throw new ApiError(401, "Invalid email or password");
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
        throw new ApiError(401, "Invalid email or password");
    }

    const { accessToken, refreshToken, sessionData } = await issueSession(user, meta);
    await authRepository.createSession(sessionData);
    await maybePruneExpiredSessions();

    return {
        user: toPublicUser(user),
        accessToken,
        refreshToken,
    };
};

/**
 * Rotates a refresh token.
 *
 * - Unknown / invalid / expired token  -> 401
 * - Token that was already rotated or revoked (reuse) -> the whole family is revoked, 401
 * - Valid token -> old session marked rotated, successor created in the same family
 */
const refreshAccessToken = async (refreshToken, meta = {}) => {
    try {
        verifyRefreshToken(refreshToken);
    } catch (error) {
        throw new ApiError(401, "Invalid or expired refresh token");
    }

    const session = await authRepository.findSessionByTokenHash(
        hashToken(refreshToken)
    );

    if (!session) {
        throw new ApiError(401, "Refresh token invalid");
    }

    if (session.revokedAt !== null || session.replacedByTokenHash !== null) {
        await authRepository.revokeSessionFamily(session.familyId);
        throw new ApiError(401, "Refresh token reuse detected. Please log in again.");
    }

    if (session.expiresAt.getTime() <= Date.now()) {
        throw new ApiError(401, "Invalid or expired refresh token");
    }

    const user = await authRepository.findById(session.userId);

    if (!user) {
        throw new ApiError(401, "Refresh token invalid");
    }

    const { accessToken, refreshToken: newRefreshToken, sessionData } =
        await issueSession(user, meta, session.familyId);

    const successor = await authRepository.rotateSession(session.id, sessionData);

    if (!successor) {
        // Lost a race: another request rotated this token first, so it was presented twice.
        await authRepository.revokeSessionFamily(session.familyId);
        throw new ApiError(401, "Refresh token reuse detected. Please log in again.");
    }

    await maybePruneExpiredSessions();

    return {
        accessToken,
        refreshToken: newRefreshToken,
    };
};

/**
 * Revokes the session identified by the presented refresh token. Idempotent:
 * an absent or unknown token is not an error.
 */
const logout = async (refreshToken) => {
    if (refreshToken) {
        await authRepository.revokeSessionByTokenHash(hashToken(refreshToken));
    }

    return {
        message: "User logged out successfully",
    };
};

module.exports = {
    register,
    login,
    refreshAccessToken,
    logout,
};
