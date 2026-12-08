const ApiError = require("../../utils/ApiError");
const jobsRepository = require("./jobs.repository");
const { createJobSchema } = require("./jobs.validation");

const isAdmin = (user) => user?.role === "ADMIN";

/**
 * Ownership rule:
 * - ADMIN may access any job.
 * - DEVELOPER may access jobs they created, plus legacy/unowned jobs (createdById null).
 * - A DEVELOPER touching another user's job gets 403.
 */
const assertCanAccess = (job, user) => {
    if (isAdmin(user)) {
        return;
    }

    if (job.createdById && job.createdById !== user.id) {
        throw new ApiError(403, "You are not allowed to access this job");
    }
};

const createJob = async (jobData, user) => {
    const validatedData = createJobSchema.parse(jobData);

    // createdById comes from the authenticated user, never from the request body
    // (the schema strips unknown keys, and this assignment is applied last).
    return await jobsRepository.create({
        ...validatedData,
        createdById: user.id,
    });
};

const getAllJobs = async (user) => {
    if (isAdmin(user)) {
        return jobsRepository.findAll();
    }

    return jobsRepository.findAll({
        OR: [{ createdById: user.id }, { createdById: null }],
    });
};

const getJobById = async (id, user) => {
    const job = await jobsRepository.findById(id);

    if (!job) {
        throw new ApiError(404, "Job not found");
    }

    assertCanAccess(job, user);

    return job;
};

const retryJob = async (id, user) => {
    // Ownership is immutable once a job exists, so checking it before the atomic
    // state transition below cannot be raced.
    const existing = await jobsRepository.findById(id);

    if (!existing) {
        throw new ApiError(404, "Job not found");
    }

    assertCanAccess(existing, user);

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
