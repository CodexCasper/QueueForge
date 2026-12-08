const express = require("express");
const { getAllWorkers, getWorkerById } = require("./workers.controller");
const authenticate = require("../../middleware/auth.middleware");
const authorize = require("../../middleware/role.middleware");

const router = express.Router();

// Operational data: ADMIN only.
router.use(authenticate, authorize("ADMIN"));

router.get("/", getAllWorkers);

router.get("/:id", getWorkerById);


module.exports = router;
