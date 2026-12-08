const crypto = require("node:crypto");

/**
 * Returns the SHA-256 hex digest of a token. Only this digest is ever persisted,
 * so a database leak does not expose usable refresh tokens.
 *
 * @param {string} token - Raw token value.
 * @returns {string} 64-character lowercase hex string.
 */
const hashToken = (token) =>
    crypto.createHash("sha256").update(token).digest("hex");

module.exports = hashToken;
