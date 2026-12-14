const jwt = require("jsonwebtoken");
const { assertJwtSecrets } = require("./env");

const JWT_ALGORITHM = "HS256";
const JWT_ISSUER = "queueforge";
const JWT_AUDIENCE = "queueforge-api";
const DEFAULT_ACCESS_EXPIRES_IN = "15m";
const DEFAULT_REFRESH_EXPIRES_IN = "7d";

const generateAccessToken = (payload) => {
    const { accessSecret } = assertJwtSecrets();
    return jwt.sign(
        { ...payload, tokenType: "access" },
        accessSecret,
        {
            algorithm: JWT_ALGORITHM,
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || DEFAULT_ACCESS_EXPIRES_IN,
        }
    );
};

/**
 * Callers must include a unique `jti` in the payload. Without it, two tokens issued
 * for the same user within the same second would be byte-identical, which would
 * collide on the unique Session.tokenHash during rotation.
 */
const generateRefreshToken = (payload) => {
    const { refreshSecret } = assertJwtSecrets();
    return jwt.sign(
        { ...payload, tokenType: "refresh" },
        refreshSecret,
        {
            algorithm: JWT_ALGORITHM,
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || DEFAULT_REFRESH_EXPIRES_IN,
        }
    );
};

const verifyAccessToken = (token) => {
    const { accessSecret } = assertJwtSecrets();
    const decoded = jwt.verify(token, accessSecret, {
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
    });
    if (decoded?.tokenType !== "access") {
        throw new Error("Invalid access token type");
    }
    return decoded;
};

const verifyRefreshToken = (token) => {
    const { refreshSecret } = assertJwtSecrets();
    const decoded = jwt.verify(token, refreshSecret, {
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
    });
    if (decoded?.tokenType !== "refresh") {
        throw new Error("Invalid refresh token type");
    }
    return decoded;
};

module.exports = {
    JWT_ALGORITHM,
    JWT_ISSUER,
    JWT_AUDIENCE,
    generateAccessToken,
    generateRefreshToken,
    verifyAccessToken,
    verifyRefreshToken,
};
