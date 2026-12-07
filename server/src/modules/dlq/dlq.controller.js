const dlqService = require("./dlq.service");
const asyncHandler = require("../../utils/asyncHandler");

const getAllFailedJobs = asyncHandler(async (req, res) => {

    const jobs = await dlqService.getAllFailedJobs();

    res.status(200).json({
        success: true,
        data: jobs,
    });
});


const deleteFailedJob = asyncHandler(async (req, res) => {

    const { id } = req.params;

    await dlqService.deleteFailedJob(id);

    res.status(200).json({
        success: true,
        message: "Dead Letter Job deleted Successfully",
    });
})

const replayJob = asyncHandler(async (req, res) => {
    const { id } = req.params;

    const replayedJob = await dlqService.replayJob(id);

    res.status(200).json({
        success: true,
        message: "Job Replayed Successfully",
        data: replayedJob,
    });
});
module.exports = {
    deleteFailedJob,
    getAllFailedJobs,
    replayJob
}