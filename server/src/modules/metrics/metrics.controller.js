const metricsService = require("./metrics.service");
const asyncHandler = require("../../utils/asyncHandler");

const getMetrics = asyncHandler(async (req, res) => {
    const metrics = await metricsService.getMetrics();

    res.status(200).json({
        success: true,
        data: metrics,
    });
});

const getPrometheusMetrics = asyncHandler(async (req, res) => {
    const body = await metricsService.getPrometheusMetrics();

    res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    res.status(200).end(body);
});

module.exports = {
    getMetrics,
    getPrometheusMetrics,
};