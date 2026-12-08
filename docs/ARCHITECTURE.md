# QueueForge — System Architecture & Reliability Design

This document details the internal architecture, PostgreSQL concurrency model, lease/fencing state machine, Archive Dead-Letter Queue (DLQ), and operational recovery runbook for **QueueForge**.

---

## 1. System Architecture

```mermaid
flowchart LR
    Client["React Dashboard / API Client"] -->|"HTTPS + Bearer JWT + httpOnly Cookie"| API["Express 5 API (src/server.js)"]
    API -->|"Helmet, CORS, Rate Limit, RequestId"| Auth["Auth & RBAC Middleware"]
    Auth -->|"Prisma 7 + pg Pool"| DB[("PostgreSQL 16")]
    WorkerPool["Worker Pool (src/worker/index.js x N)"] -->|"SKIP LOCKED Claim, Lease Renew, Reaper"| DB
    API -->|"JSON Logs (stdout/stderr)"| Logs["Structured Log Sink"]
    WorkerPool -->|"JSON Lifecycle Logs"| Logs
    Prom["Prometheus Scraper"] -->|"GET /metrics (text/plain)"| API
```

### Process Separation
- **API Process (`src/server.js`)**: Handles HTTP ingestion, auth/session rotation, RBAC, job submission, DLQ administration, health probes (`GET /health`), and metrics (`GET /api/metrics`, `GET /metrics`).
- **Worker Process (`src/worker/index.js`)**: Runs `WORKER_CONCURRENCY` independent slots (`1..50`), a worker heartbeat timer (`5000ms`), and an expired-lease reaper (`REAPER_INTERVAL_MS`). API and worker scale independently.

---

## 2. Database Entity-Relationship Model

```mermaid
erDiagram
    User ||--o{ Session : "owns"
    User ||--o{ Job : "creates"
    worker ||--o{ Job : "leases"
    Job ||--o{ DeadLetterJob : "archives"

    User {
        string id PK
        string name
        string email UK
        string password
        Role role
        datetime createdAt
        datetime updatedAt
    }

    Session {
        string id PK
        string userId FK
        string tokenHash UK
        string familyId
        string userAgent
        string ipAddress
        datetime expiresAt
        datetime revokedAt
        string replacedByTokenHash
    }

    worker {
        string id PK
        string workerName
        Workerstatus status
        datetime lastHeartBeat
    }

    Job {
        string id PK
        string jobName
        jsonb payload
        JobStatus status
        int priority
        int attempts
        int maxAttempts
        int totalAttempts
        datetime nextRunAt
        string workerId FK
        datetime lockedAt
        datetime leaseExpiresAt
        int leaseVersion
        string lastError
        string createdById FK
    }

    DeadLetterJob {
        string id PK
        string originalJobId FK
        string jobName
        jsonb payload
        int priority
        int attempts
        int maxAttempts
        string failureReason
        datetime failedAt
        datetime replayedAt
    }
```

### Hot-Path Indexing
- `Job(status, nextRunAt, priority, createdAt)`: Accelerates ready-job claiming (`status = 'PENDING' AND "nextRunAt" <= NOW() ORDER BY priority DESC, "createdAt" ASC`).
- `Job(status, leaseExpiresAt)`: Accelerates periodic expired-lease reaper scans (`status = 'PROCESSING' AND "leaseExpiresAt" < NOW()`).
- `DeadLetterJob(originalJobId)`: Supports multi-cycle archive lookups and `ON DELETE RESTRICT` integrity checks.
- `Session(tokenHash)` (unique), `Session(userId)`, `Session(familyId)`: Constant-time token lookup and instant family-wide revocation.

---

## 3. Job Lifecycle, Lease Fencing & Archive DLQ

```mermaid
stateDiagram-v2
    [*] --> PENDING: "POST /api/jobs (attempts=0, nextRunAt=NOW)"
    PENDING --> PROCESSING: "claimNextJob (SKIP LOCKED, leaseVersion+1, attempts+1)"
    PROCESSING --> COMPLETED: "completeJob (fenced by workerId + leaseVersion)"
    PROCESSING --> PENDING: "failJob / reaper if attempts < maxAttempts (backoff nextRunAt)"
    PROCESSING --> FAILED: "failJob / reaper if attempts >= maxAttempts + insert DeadLetterJob"
    FAILED --> PENDING: "PATCH /api/jobs/:id/retry OR PATCH /api/dlq/:id/replay (attempts=0, replayedAt=NOW)"
    COMPLETED --> [*]
```

### Concurrent Claiming (`FOR UPDATE SKIP LOCKED`)
Each worker slot executes a single atomic PostgreSQL CTE (`jobs.repository.js#claimNextJob`):
1. Selects 1 row with `status = 'PENDING' AND "nextRunAt" <= NOW()` ordered by `priority DESC, "createdAt" ASC` using `FOR UPDATE SKIP LOCKED`.
2. Updates that row in the same statement: `status = 'PROCESSING'`, `workerId`, `lockedAt = NOW()`, `leaseExpiresAt = NOW() + leaseDurationMs`, `leaseVersion = leaseVersion + 1`, `attempts = attempts + 1`, and `totalAttempts = totalAttempts + 1`.
3. Concurrent workers never block on locked rows and never double-claim the same job.

### Lease Expiration, Renewal & Fencing Tokens
- **Lease Renewal**: While executing a job, a per-job timer calls `renewJobLease(jobId, workerId, leaseVersion, leaseDurationMs)` every `LEASE_RENEWAL_INTERVAL_MS`. Renewal succeeds **only** if `status = 'PROCESSING'`, `workerId`, and `leaseVersion` match.
- **Expired Lease Reaper**: `reclaimExpiredJobs()` runs inside a transaction with `FOR UPDATE SKIP LOCKED` on `status = 'PROCESSING' AND "leaseExpiresAt" < NOW()`, incrementing `leaseVersion` and either requeuing (`attempts < maxAttempts`, `lastError = 'Lease expired before completion'`) or archiving to DLQ (`attempts >= maxAttempts`).
- **Fencing**: If a paused/zombie worker wakes up late after its lease was reclaimed, its `leaseVersion` no longer matches. `renewJobLease`, `completeJob`, and `failJob` all fence on `(id, status = 'PROCESSING', workerId, leaseVersion)`, preventing stale overwrites.

### Archive DLQ & Concurrent Replay Safety
- Unlike destructive move-and-delete DLQs, QueueForge marks the exhausted `Job` as `FAILED` and creates a `DeadLetterJob` archive record linked by `originalJobId` (`ON DELETE RESTRICT`).
- `replayDLQJob(dlqId)` acquires `FOR UPDATE` on the `DeadLetterJob` row inside a transaction:
  - Returns `404` if missing or `409 Conflict` if `replayedAt !== null` (preventing two admins from double-replaying).
  - Resets the linked `Job` (`status = 'PENDING'`, `attempts = 0`, `nextRunAt = NOW()`, clears lock fields) while preserving `id` and `totalAttempts`.
  - Sets `replayedAt = NOW()` on the DLQ archive record. If the job exhausts retries again later, a second `DeadLetterJob` row is appended for full audit history.

---

## 4. Failure-Handling & Operations Runbook

### Scenario A: Worker Process Crashes Mid-Job (`SIGKILL` / OOM)
1. **Detection**: `worker_heartbeat` stops updating; `GET /api/workers` reports `isHealthy: false` after `WORKER_STALE_THRESHOLD_MS` (default `15s`); `GET /api/metrics` increments `staleWorkers`.
2. **Automatic Recovery**: Live workers' `reclaimExpiredJobs()` reaper detects `leaseExpiresAt < NOW()` (default `30s`), logs `lease_reclaimed`, increments `leaseVersion`, and requeues or archives the abandoned job.
3. **Action**: Inspect `docker compose logs worker` (or structured JSON logs filtered by `workerId`) for OOM/crash root cause and restart/scale the worker container.

### Scenario B: PostgreSQL Temporarily Unreachable
1. **Symptoms**: `GET /health` returns HTTP `503` (`database: "disconnected"`); worker logs `claim_error` / `reaper_failed` and backs off by `WORKER_POLL_INTERVAL_MS`.
2. **Recovery**: Once Postgres recovers, `GET /health` automatically returns `200` and worker polling resumes without manual intervention.

### Scenario C: Poison-Pill / Hung Jobs
1. **Symptoms**: `job_failed` logs show `"Job execution timed out after <ms>ms"` or repeated `job_moved_to_dlq` events; `activeDlqCount` climbs in `GET /api/metrics`.
2. **Action**:
   - Inspect failures via `GET /api/dlq` (or the Dashboard DLQ tab).
   - Fix the underlying bug or external dependency.
   - Replay selectively via `PATCH /api/dlq/:id/replay`, or purge permanent invalid entries via `DELETE /api/dlq/:id`.

### Scenario D: Refresh Token Reuse Alert (`401 Refresh token reuse detected`)
1. **Mechanism**: Presenting a rotated or revoked refresh cookie causes `auth.services.js` to revoke every `Session` sharing that `familyId` and clear the client cookie.
2. **Action**: The affected user only needs to sign in again; if suspicious activity is suspected across multiple accounts, inspect `Session` rows (`ipAddress`, `userAgent`, `familyId`) and force password reset (`PATCH /api/users/change-password` revokes all active sessions).
