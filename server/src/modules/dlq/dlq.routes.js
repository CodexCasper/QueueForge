const express = require("express");
const { deleteFailedJob, getAllFailedJobs, replayJob } = require("./dlq.controller");

const router = express.Router();

router.get("/", getAllFailedJobs);

router.delete("/:id", deleteFailedJob);

router.patch("/:id/replay", replayJob);


module.exports = router;