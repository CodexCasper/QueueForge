const express = require("express");

const authController = require("../../modules/auth/auth.controller");

const router = express.Router();

router.post("/register", authController.register);

router.post("/login", authController.login);

router.post("/refresh", authController.refreshAccessToken);

// Logout is driven by the httpOnly refresh cookie, so it works even after the
// short-lived access token has expired.
router.post("/logout", authController.logout);

module.exports = router;
