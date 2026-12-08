const express = require("express");
const { getMetrics } = require("./metrics.controller");
const authenticate = require("../../middleware/auth.middleware");
const authorize = require("../../middleware/role.middleware");


const router = express.Router();

// Queue statistics: ADMIN only.
router.use(authenticate, authorize("ADMIN"));

router.get("/", getMetrics);

module.exports = router;
