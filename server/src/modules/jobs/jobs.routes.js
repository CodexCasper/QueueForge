const express = require("express");
const jobsController = require("./jobs.controller");
const authenticate = require("../../middleware/auth.middleware");
const authorize = require("../../middleware/role.middleware");

const router = express.Router();

// Every jobs route requires a signed-in DEVELOPER or ADMIN; per-job ownership
// is enforced in the service layer.
router.use(authenticate, authorize("DEVELOPER", "ADMIN"));

router.post("/", jobsController.createJob);

router.get("/", jobsController.getAllJobs);

router.get("/:id", jobsController.getJobById);

router.patch("/:id/retry", jobsController.retryJob);

module.exports = router;
