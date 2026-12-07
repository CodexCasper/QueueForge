-- AlterTable
ALTER TABLE "DeadLetterJob" ADD COLUMN     "replayedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "leaseExpiresAt" TIMESTAMP(3),
ADD COLUMN     "leaseVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lockedAt" TIMESTAMP(3),
ADD COLUMN     "nextRunAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "totalAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "workerId" TEXT;

-- CreateIndex
CREATE INDEX "DeadLetterJob_originalJobId_idx" ON "DeadLetterJob"("originalJobId");

-- CreateIndex
CREATE INDEX "Job_status_nextRunAt_priority_createdAt_idx" ON "Job"("status", "nextRunAt", "priority", "createdAt");

-- CreateIndex
CREATE INDEX "Job_status_leaseExpiresAt_idx" ON "Job"("status", "leaseExpiresAt");

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "worker"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill totalAttempts for existing Job rows
UPDATE "Job"
SET "totalAttempts" = "attempts"
WHERE "totalAttempts" = 0 AND "attempts" > 0;

-- Backfill missing parent Job rows for legacy Move-model DeadLetterJob records
INSERT INTO "Job" (
    "id",
    "jobName",
    "payload",
    "status",
    "priority",
    "attempts",
    "maxAttempts",
    "totalAttempts",
    "lastError",
    "createdAt",
    "updatedAt"
)
SELECT DISTINCT ON (d."originalJobId")
    d."originalJobId",
    d."jobName",
    d."payload",
    'FAILED'::"JobStatus",
    d."priority",
    d."attempts",
    d."maxAttempts",
    d."attempts",
    d."failureReason",
    d."failedAt",
    d."failedAt"
FROM "DeadLetterJob" d
WHERE NOT EXISTS (
    SELECT 1 FROM "Job" j WHERE j."id" = d."originalJobId"
)
ORDER BY d."originalJobId", d."failedAt" DESC
ON CONFLICT ("id") DO NOTHING;

-- AddForeignKey
ALTER TABLE "DeadLetterJob" ADD CONSTRAINT "DeadLetterJob_originalJobId_fkey" FOREIGN KEY ("originalJobId") REFERENCES "Job"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
