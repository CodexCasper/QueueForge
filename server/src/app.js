const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");

const jobsRouter = require("./modules/jobs/jobs.routes");
const dlqRoutes = require("./modules/dlq/dlq.routes");
const workersRoutes = require("./modules/workers/workers.routes");
const metricsRoutes = require("./modules/metrics/metrics.routes");
const authRoutes = require("./modules/auth/auth.routes");
const userRoutes = require("./modules/users/user.routes");


const errorHandler = require("./middleware/error.middleware");
const ApiError = require("./utils/ApiError");

const app = express();

//Middlewares
app.use(cors());
app.use(express.json());
app.use(cookieParser());

app.get("/", (req, res) => {
    res.status(200).json({
        success: true,
        message: "QueueForge API is running",
    });
});

app.use("/api/jobs" , jobsRouter);
app.use("/api/dlq" , dlqRoutes);
app.use("/api/workers" , workersRoutes);
app.use("/api/metrics" , metricsRoutes);
app.use("/api/auth" , authRoutes);
app.use("/api/users" , userRoutes);

app.use((req, res, next) => {
    next(new ApiError(404, `Route ${req.method} ${req.originalUrl} not found`));
});

app.use(errorHandler);

module.exports = app;