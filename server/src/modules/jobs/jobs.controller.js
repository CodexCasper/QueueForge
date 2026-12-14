const asyncHandler = require("../../utils/asyncHandler");
const { parseLimitQuery } = require("../../utils/pagination");
const jobsService = require("./jobs.service");

const createJob = asyncHandler(async (req, res) => {
    const job = await jobsService.createJob(req.body, req.user);

    res.status(201).json({
        success: true,
        data: job,
    });
});

const getAllJobs = asyncHandler(async (req, res) => {
    const limit = parseLimitQuery(req.query?.limit);
    const jobs = await jobsService.getAllJobs(req.user, { limit });

    res.status(200).json({
        success: true,
        count: jobs.length,
        data: jobs,
    });
});

const getJobById = asyncHandler(async (req, res) => {
    const job = await jobsService.getJobById(req.params.id, req.user);

    res.status(200).json({
        success: true,
        data: job,
    });
});

const retryJob = asyncHandler(async (req, res) => {
    const job = await jobsService.retryJob(req.params.id, req.user);

    res.status(200).json({
        success: true,
        data: job,
    });
});

module.exports = {
    createJob,
    getAllJobs,
    getJobById,
    retryJob,
};
