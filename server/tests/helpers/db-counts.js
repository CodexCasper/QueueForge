require("dotenv").config();
const p = require("../src/config/prisma");

(async () => {
    const counts = {
        Job: await p.job.count(),
        DeadLetterJob: await p.deadLetterJob.count(),
        Worker: await p.worker.count(),
        Session: await p.session.count(),
        User: await p.user.count(),
        PendingJobs: await p.job.count({ where: { status: "PENDING" } }),
        ProcessingJobs: await p.job.count({ where: { status: "PROCESSING" } }),
    };
    console.log("COUNTS " + JSON.stringify(counts));
    await p.$disconnect();
})();
