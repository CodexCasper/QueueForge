const ApiError = require("../../utils/ApiError");
const jobsRepository = require("./jobs.repository");
const { createJobSchema } = require("./jobs.validation");

const createJob = async (jobData) => {
    const validatedData = createJobSchema.parse(jobData);

    return await jobsRepository.create(validatedData);
};

const getAllJobs = async () => {
    return jobsRepository.findAll();
};

const getJobById = async (id) => {
    const job = await jobsRepository.findById(id);

    if (!job) {
        throw new ApiError(404, "Job not found");
    }

    return job;
};

const retryJob = async (id) => {
    const result = await jobsRepository.retryFailedJob(id);

    if (result.status === "NOT_FOUND") {
        throw new ApiError(404, "Job not found");
    }

    if (result.status === "INVALID_STATE") {
        throw new ApiError(
            409,
            `Cannot retry job with status ${result.job.status}`
        );
    }

    return result.job;
};

module.exports = {
    createJob,
    getAllJobs,
    getJobById,
    retryJob,
};