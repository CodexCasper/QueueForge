const express = require("express");
const { deleteFailedJob, getAllFailedJobs, replayJob } = require("./dlq.controller");
const authenticate = require("../../middleware/auth.middleware");
const authorize = require("../../middleware/role.middleware");

const router = express.Router();

// DLQ exposes job payloads and destructive actions: ADMIN only.
router.use(authenticate, authorize("ADMIN"));

router.get("/", getAllFailedJobs);

router.delete("/:id", deleteFailedJob);

router.patch("/:id/replay", replayJob);


module.exports = router;
