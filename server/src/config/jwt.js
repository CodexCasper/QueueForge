const jwt = require("jsonwebtoken");

const JWT_ALGORITHM = "HS256";
const DEFAULT_ACCESS_EXPIRES_IN = "15m";
const DEFAULT_REFRESH_EXPIRES_IN = "7d";

const generateAccessToken = (payload) => {
    return jwt.sign(payload, process.env.JWT_ACCESS_SECRET, {
        algorithm: JWT_ALGORITHM,
        expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || DEFAULT_ACCESS_EXPIRES_IN,
    });
};

/**
 * Callers must include a unique `jti` in the payload. Without it, two tokens issued
 * for the same user within the same second would be byte-identical, which would
 * collide on the unique Session.tokenHash during rotation.
 */
const generateRefreshToken = (payload) => {
    return jwt.sign(payload, process.env.JWT_REFRESH_SECRET, {
        algorithm: JWT_ALGORITHM,
        expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || DEFAULT_REFRESH_EXPIRES_IN,
    });
};

const verifyAccessToken = (token) => {
    return jwt.verify(token, process.env.JWT_ACCESS_SECRET, {
        algorithms: [JWT_ALGORITHM],
    });
};

const verifyRefreshToken = (token) => {
    return jwt.verify(token, process.env.JWT_REFRESH_SECRET, {
        algorithms: [JWT_ALGORITHM],
    });
};

module.exports = {
    generateAccessToken,
    generateRefreshToken,
    verifyAccessToken,
    verifyRefreshToken,
};
