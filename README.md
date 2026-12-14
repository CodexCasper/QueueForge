# QueueForge

**Durable, PostgreSQL-backed background job engine with zero black boxes.**

![Node.js 22](https://img.shields.io/badge/Node.js-22-339933?style=flat-square&logo=node.js&logoColor=white)
![Express 5](https://img.shields.io/badge/Express-5-000000?style=flat-square&logo=express&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Prisma 7](https://img.shields.io/badge/Prisma-7.10-2D3748?style=flat-square&logo=prisma&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=000000)
![Three.js](https://img.shields.io/badge/Three.js-0.187-000000?style=flat-square&logo=threedotjs&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white)

## Live Deployment

| Service | Platform | Live URL |
| :--- | :--- | :--- |
| **Frontend Console (React 19 + Three.js)** | Vercel | https://queue-forge-62uvulv2y-parth-bindals-projects.vercel.app |
| **Backend REST API & Embedded Worker** | Render | https://queueforge-api-oy6k.onrender.com |
| **Health & Database Check** | Render + Neon | https://queueforge-api-oy6k.onrender.com/health |
| **PostgreSQL Database** | Neon Serverless | PostgreSQL 17 (`FOR UPDATE SKIP LOCKED` + Prisma 7) |

Most background queue libraries abstract execution behind opaque worker loops or add Redis/broker infrastructure purely for transport. **QueueForge** implements a durable, observable job engine directly on PostgreSQL and exposes every internal state transition—priority-ordered atomic claiming, monotonic fencing tokens, full-jitter exponential backoff, lease heartbeat recovery, and dead-letter archive replay—through both its API and an interactive 3D control plane.

---

## Demo & Architecture Walkthrough

> **[3D Architecture & Live Console Walkthrough Video — Coming Soon]**

---

## System Architecture

```mermaid
flowchart LR
    UI["React 19 + Three.js Telemetry Console<br/>(Vercel / client/)"] -->|HTTPS + HttpOnly Refresh Cookie| API["Express 5 Layered REST API<br/>(Controller → Service → Repository)"]
    API -->|Prisma 7 + pg.Pool| DB[("Neon PostgreSQL<br/>Job · worker · DeadLetterJob · User · Session")]
    W["Concurrent Workers<br/>(FOR UPDATE SKIP LOCKED + Lease Heartbeats)"] -->|Atomic Claims, Renewals & Reaper| DB
    API -->|/health · /metrics · JSON Logs| OBS["Observability & OpenAPI (/openapi.yaml)"]
    W -->|Structured Lifecycle Events| OBS
```

### Deployment Topologies

- **Multi-Worker Horizontal Scaling Mode (`npm run worker`)**: The Express HTTP API (`server/src/server.js`) and worker runner (`server/src/worker/index.js`) run as decoupled OS processes or Docker Compose services (`docker compose up --scale worker=3`). Each worker runs `1..50` concurrent execution slots (`WORKER_CONCURRENCY`) and, when `PORT` is provided by a PaaS host, serves `200 OK` health checks on `GET /` and `GET /health`.
- **Single-Service PaaS Mode (`ENABLE_EMBEDDED_WORKER=true`)**: Enables the worker execution loop inside `server/src/server.js` alongside Express so free/single-container PaaS deployments can run API + worker in one process while still draining both HTTP connections and active in-flight jobs cleanly on `SIGINT`/`SIGTERM`.

---

## Core Distributed Systems & Reliability Guarantees

- **Atomic Contention-Free Claiming (`FOR UPDATE SKIP LOCKED`)**: `claimNextJob` executes a single PostgreSQL CTE selecting ready `PENDING` rows (`"nextRunAt" <= (NOW() AT TIME ZONE 'UTC')`) ordered by `priority DESC, "createdAt" ASC` with `LIMIT 1 FOR UPDATE SKIP LOCKED`, then transitions the claimed row to `PROCESSING` without blocking peer workers or risking double-claims.
- **Fenced Leases & Crash Recovery**: Claiming writes `workerId`, `lockedAt`, `leaseExpiresAt`, increments `attempts` and `totalAttempts`, and increments a monotonic `leaseVersion` fencing token. In-flight jobs renew leases periodically (`renewJobLease`), crashed workers' expired leases are reclaimed by `reclaimExpiredJobs` (incrementing `leaseVersion`), and stale/zombie workers are fenced out on `renewJobLease`, `completeJob`, and `failJob`.
- **Full-Jitter Exponential Backoff**: Failures with `attempts < maxAttempts` compute `max(1, floor(random() * min(900000, 5000 * 2^(attempt - 1))))` ms and schedule `"nextRunAt" = (NOW() AT TIME ZONE 'UTC') + delay`, spreading retries smoothly to avoid thundering-herd spikes.
- **Archive Dead-Letter Queue (DLQ) & Safe Replay**: When `attempts >= maxAttempts`, `failJob` atomically marks the `Job` row `FAILED` (preserving full job history) and inserts an immutable `DeadLetterJob` snapshot linked via `originalJobId` (`ON DELETE RESTRICT`). Concurrent `PATCH /api/dlq/:id/replay` requests acquire a row lock (`FOR UPDATE`), reset the original `Job` to `PENDING` (`attempts = 0`, preserving `totalAttempts`), and stamp `replayedAt`—allowing strictly one caller to succeed (`200`) and rejecting duplicates (`409 Conflict`).
- **PostgreSQL UTC Clock Consistency**: All raw SQL lease expirations, delayed retry timestamps, heartbeat updates (`worker.lastHeartBeat`), and DB latency aggregations use `(NOW() AT TIME ZONE 'UTC')` so Prisma `TIMESTAMP(3)` columns never drift across timezones.

---

## Security & Access Control

- **Authentication & Token Hygiene**: Passwords are hashed with `bcrypt`. Access tokens are short-lived `HS256` JWTs (`15m`) scoped with `tokenType: "access"`, `iss: "queueforge"`, and `aud: "queueforge-api"`, kept strictly in browser memory (`client/src/api/client.js` uses a single-flight `inFlightRefresh` mutex to avoid parallel refresh races).
- **Refresh Rotation & Reuse Detection**: Refresh tokens are delivered exclusively in `HttpOnly; SameSite=Strict; Path=/api/auth` cookies (`Secure` in production), stored in PostgreSQL `Session` rows as SHA-256 hashes, rotated via compare-and-set transactions, and protected by automatic full-family revocation if a rotated token is presented twice. Expired and stale revoked sessions are pruned automatically, and `PATCH /api/users/change-password` revokes all active user sessions.
- **RBAC & Input Hardening**: `DEVELOPER` users are scoped strictly to jobs where `createdById === req.user.id` (`403` on peer or unowned `createdById: null` jobs), while fleet, DLQ, and metrics endpoints require `ADMIN`. `app.js` enforces `helmet`, credentialed CORS supporting comma-separated `CORS_ORIGINS`/`CORS_ORIGIN` + Vercel preview domains without `*`, `64kb` JSON limits, recursive payload sanitization rejecting `__proto__`/`constructor`/`prototype` keys and nesting depth `> 8`, and separate `/api/auth` vs `/api` rate limiters.

---

## Observability & Interactive Console

- **Structured Logging & Correlation**: Dependency-free single-line JSON logs emit `X-Request-Id` HTTP request traces alongside worker lifecycle events (`worker_registered`, `lease_reclaimed`, `job_claimed`, `job_started`, `job_completed`, `job_failed`, `job_retried`, `job_moved_to_dlq`, `worker_shutdown`).
- **Health & Metrics**: `GET /health` verifies live PostgreSQL reachability, `GET /api/metrics` reports queue depth (`readyJobs`, `delayedJobs`, `processingJobs`, `completedJobs`, `failedJobs`), DLQ triage counts (`activeDlqCount` vs `totalDlqCount`), worker fleet health (`activeWorkers`, `staleWorkers`, `inactiveWorkers`), and DB-backed wait telemetry, and `GET /metrics` exports Prometheus `text/plain; version=0.0.4` metrics.
- **3D Control Plane (`client/`)**: Built with React 19, Vite, Tailwind CSS, Framer Motion, and React Three Fiber (`QueueScene3D`), featuring a live Failure Lab simulator (`Sandbox`) on `/`, role-aware console navigation, `EnqueueDrawer` templates with live JSON validation, slide-over `JobDrawer` inspection, `WorkersPanel` heartbeat monitoring, and `DlqPanel` triage & replay.

---

## REST API Reference

| Method & Path | Access | Description |
| :--- | :--- | :--- |
| `GET /` | Public | API status banner |
| `GET /health` | Public | PostgreSQL connectivity check (`200` / `503`) |
| `GET /openapi.yaml`, `GET /api/docs/openapi.yaml` | Public | Cached OpenAPI 3.0.3 YAML specification |
| `POST /api/auth/register` | Public (Auth limiter) | Register `DEVELOPER` user and set refresh cookie |
| `POST /api/auth/login` | Public (Auth limiter) | Authenticate credentials and create `Session` |
| `POST /api/auth/refresh` | Refresh Cookie (Auth limiter) | Rotate refresh token and detect token reuse |
| `POST /api/auth/logout` | Refresh Cookie (Auth limiter) | Revoke active session and clear refresh cookie |
| `GET /api/users/me` | `DEVELOPER`, `ADMIN` | Get current user profile |
| `PATCH /api/users/me` | `DEVELOPER`, `ADMIN` | Update profile name or email |
| `PATCH /api/users/change-password` | `DEVELOPER`, `ADMIN` | Change password and revoke all active sessions |
| `POST /api/jobs` | `DEVELOPER`, `ADMIN` | Enqueue job (`jobName`, `payload`, `priority`, `maxAttempts`) |
| `GET /api/jobs` | `DEVELOPER` (own), `ADMIN` (all) | List jobs (bounded `?limit=`, default `100`, max `500`) |
| `GET /api/jobs/:id` | `DEVELOPER` (own), `ADMIN` (all) | Inspect single job (`403` for non-owners) |
| `PATCH /api/jobs/:id/retry` | `DEVELOPER` (own), `ADMIN` (all) | Reset a `FAILED` job back to `PENDING` |
| `GET /api/workers` | `ADMIN` | List workers with computed `isHealthy` status |
| `GET /api/workers/:id` | `ADMIN` | Inspect worker node by ID |
| `GET /api/dlq` | `ADMIN` | List dead-letter archive rows (bounded `?limit=`) |
| `PATCH /api/dlq/:id/replay` | `ADMIN` | Atomically requeue archived job and stamp `replayedAt` |
| `DELETE /api/dlq/:id` | `ADMIN` | Permanently delete a DLQ archive entry |
| `GET /api/metrics` | `ADMIN` | Enriched JSON queue, DLQ, worker, and wait metrics |
| `GET /metrics` | `ADMIN` (or `METRICS_PUBLIC=true`) | Prometheus metrics exposition |

---

## Repository Structure

```text
QueueForge/
├── .github/workflows/ci.yml   # GitHub Actions CI: Postgres 16 tests, client build, npm audit, Docker builds
├── docker-compose.yml         # Multi-container stack: postgres, migrate, api, scalable worker
├── .env.docker.example        # Docker Compose environment template
├── docs/
│   ├── ARCHITECTURE.md        # Sequence, ER, and state-machine diagrams + operations runbook
│   ├── openapi.yaml           # OpenAPI 3.0.3 API contract
│   └── SECURITY_AUDIT.md      # Adversarial security audit findings (SEC-01..SEC-16)
├── server/
│   ├── Dockerfile             # Multi-stage node:22-slim image (migrator, api, worker)
│   ├── prisma/                # Prisma 7 schema & forward-only PostgreSQL migrations
│   ├── src/
│   │   ├── config/            # Env validation, Prisma pg.Pool adapter, JWT, CORS, cookies
│   │   ├── middleware/        # Auth, RBAC, Zod validation, X-Request-Id, rate limits, errorHandler
│   │   ├── modules/           # auth, users, jobs, dlq, workers, metrics
│   │   ├── scripts/           # Idempotent seedAdmin.js CLI bootstrap
│   │   ├── utils/             # JSON logger, pagination, telemetry, tokenHash, ApiError, sleep
│   │   └── worker/            # Worker loop, concurrency pool, timeout wrapper, processor
│   └── tests/                 # 51 automated unit, API, scale, crash/fencing & hardening tests
└── client/                    # React 19 + Vite + Tailwind + Three.js operational dashboard
```

---

## Quick Start

### Option 1: Docker Compose

```bash
cp .env.docker.example .env.docker
# Edit .env.docker and set POSTGRES_PASSWORD, JWT_SECRET, and JWT_REFRESH_SECRET (>= 32 chars)

docker compose --env-file .env.docker up --build -d

# Scale worker containers horizontally
docker compose --env-file .env.docker up -d --scale worker=3

# Seed an initial ADMIN user
docker compose --env-file .env.docker exec api node src/scripts/seedAdmin.js
```

Verify health:

```bash
curl http://localhost:5000/health
```

### Option 2: Local Development

#### Prerequisites
- Node.js `>= 22`
- PostgreSQL `16`

#### 1. Backend & Worker (`server/`)

```bash
cd server
npm ci
cp .env.example .env
# Set DATABASE_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, and ADMIN_* in .env

# Generate Prisma Client & apply forward-only migrations
./node_modules/.bin/prisma generate
./node_modules/.bin/prisma migrate deploy

# Bootstrap an ADMIN account
npm run seed:admin

# Terminal 1: Start Express API (http://localhost:5000)
npm start

# Terminal 2: Start decoupled background worker
npm run worker
```

> On Windows PowerShell, use `.\node_modules\.bin\prisma.cmd` in place of `./node_modules/.bin/prisma`.

#### 2. Frontend Console (`client/`)

```bash
cd client
npm ci
cp .env.example .env
npm run dev
```

Open `http://localhost:5173`.

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `5000` | HTTP port for API (and optional health endpoint when running `npm run worker`) |
| `NODE_ENV` | `development` | Enables `Secure` refresh cookies and `>= 32`-character secret validation in `production` |
| `DATABASE_URL` | *Required* | PostgreSQL connection string |
| `DB_POOL_MAX` | `10` | Maximum `pg.Pool` connections per process (`1..100`) |
| `JWT_ACCESS_SECRET` / `JWT_SECRET` | *Required* | `HS256` signing secret for access tokens (must differ from refresh secret) |
| `JWT_REFRESH_SECRET` | *Required* | `HS256` signing secret for refresh tokens |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | Access JWT lifetime |
| `JWT_REFRESH_EXPIRES_IN` | `7d` | Refresh token & cookie lifetime |
| `CORS_ORIGINS` / `CORS_ORIGIN` | `http://localhost:5173` | Comma-separated allowed origins (Vercel `queue-forge*.vercel.app` origins are also allowed) |
| `TRUST_PROXY` | `0` | Reverse-proxy hop count for Express IP detection |
| `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_WINDOW_MS` | `20` / `900000` | Auth endpoint rate-limit ceiling and window |
| `API_RATE_LIMIT_MAX` / `API_RATE_LIMIT_WINDOW_MS` | `300` / `60000` | General API rate-limit ceiling and window |
| `ENABLE_EMBEDDED_WORKER` | `false` | Set `true` to run the worker loop inside `src/server.js` |
| `WORKER_CONCURRENCY` | `1` | Concurrent execution slots per worker process (`1..50`) |
| `WORKER_POLL_INTERVAL_MS` | `2000` | Sleep duration when no ready jobs are queued |
| `JOB_LEASE_DURATION_MS` | `30000` | Lease duration before expired-job reclamation |
| `LEASE_RENEWAL_INTERVAL_MS` | `5000` | Heartbeat renewal interval for active jobs |
| `REAPER_INTERVAL_MS` | `10000` | Expired-lease scan interval |
| `JOB_EXECUTION_TIMEOUT_MS` / `MAX_JOB_TIMEOUT_MS` | `30000` / `60000` | Default per-job execution timeout and upper cap (`100..60000` ms) |
| `MAX_JOB_DELAY_MS` | `10000` | Upper cap on simulated job `payload.delayMs` (`0..10000` ms) |
| `WORKER_STALE_THRESHOLD_MS` | `15000` | Heartbeat age threshold for `isHealthy` and `staleWorkers` |
| `LOG_LEVEL` | `info` (`silent` in test) | Minimum structured JSON log level |
| `METRICS_PUBLIC` | `false` | Set `true` to permit unauthenticated Prometheus scraping on `GET /metrics` |
| `ADMIN_NAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | *Required for seed* | Admin account credentials used by `npm run seed:admin` |
| `VITE_API_URL` | `http://localhost:5000` | Backend base URL for `client/` |

---

## Testing & Verification

Run the PostgreSQL-backed automated test suite (`51` tests across unit, API, RBAC, concurrency scale, crash/fencing, and security hardening):

```bash
cd server
npm test
```

Build the frontend bundle:

```bash
cd client
npm run build
```

Additional documentation:
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Sequence, ER, and state-machine diagrams plus operational recovery runbook
- [docs/openapi.yaml](docs/openapi.yaml) — OpenAPI 3.0.3 schema specification
- [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md) — Security findings and hardening audit
