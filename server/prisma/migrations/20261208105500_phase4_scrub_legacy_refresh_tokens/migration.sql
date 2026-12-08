-- Data-only migration (no schema change).
-- Sessions now store only SHA-256 token hashes. Legacy plaintext refresh tokens in
-- "User"."refreshToken" have no Session row and can no longer be used to refresh,
-- so scrub them rather than leaving credentials at rest.
UPDATE "User" SET "refreshToken" = NULL WHERE "refreshToken" IS NOT NULL;
