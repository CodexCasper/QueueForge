# QueueForge

**QueueForge** is a PostgreSQL-backed distributed background job processing engine and 3D operational control plane built with **Node.js**, **Express 5**, **Prisma 7**, **PostgreSQL 16**, and **React**. It implements production-grade queue internals—atomic `FOR UPDATE SKIP LOCKED` job claiming, monotonic lease fencing, full-jitter exponential backoff, archive-based dead-letter replay, and session-rotated RBAC—without external brokers such as Redis or RabbitMQ.

---

## Key Engineering Highlights

- **Lock-Free Concurrent Claiming (`FOR UPDATE SKIP LOCKED`)**: Single-statement PostgreSQL CTE claims ready `PENDING` jobs (`"nextRunAt" <= (NOW() AT TIME ZONE 'UTC')`) ordered by `priority DESC, "createdAt" ASC`, guaranteeing zero duplicate claims across horizontal worker replicas and multi-slot concurrency pools.
- **Fenced Leases & Crash Recovery**: Claiming atomically writes `workerId`, `lockedAt`, `leaseExpiresAt`, increments `attempts` and `totalAttempts`, and bumps a monotonic `leaseVersion` fencing token. In-flight jobs periodically renew leases, a background reaper (`reclaimExpiredJobs`) reclaims expired leases from crashed workers, and stale workers are rejected on `renewJobLease`, `completeJob`, and `failJob`.
- **Full-Jitter Exponential Backoff**: Failed jobs with remaining attempts are rescheduled using `max(1, floor(random() * min(900000, 5000 * 2^(attempt - 1))))` ms, preventing synchronized retry storms.
- **Archive Dead-Letter Queue (DLQ) & Safe Replay**: Exhausted jobs transition to `FAILED` (retained in `Job`) while inserting an immutable `DeadLetterJob` snapshot (`ON DELETE RESTRICT`). Replaying a DLQ entry atomically resets the original `Job` (`attempts = 0`, preserving `id` and `totalAttempts`) and stamps `replayedAt`, rejecting concurrent or duplicate replays with `409 Conflict`.
- **Hardened Auth, Session Rotation & RBAC**:
  - `bcrypt` password hashing, short-lived `HS256` access JWTs (`15m`, typed with `tokenType`, `iss`, `aud`, stored strictly in browser memory), and `HttpOnly; SameSite=Strict; Path=/api/auth` refresh cookies backed by SHA-256 hashed `Session` rows.
  - Compare-and-set refresh rotation with full rotation-family revocation on token reuse, full session invalidation on password change, and automatic pruning of expired/stale revoked sessions.
  - Strict `DEVELOPER` job ownership (`createdById === req.user.id`), `ADMIN`-only fleet/DLQ/metrics routes, `helmet`, explicit credentialed CORS, `64kb` body limits, prototype-pollution/depth-capped payload validation, and scoped `/api/auth` vs `/api` rate limiters.
- **Decoupled Processes & Graceful Shutdown**: Independent HTTP API (`src/server.js`) and scalable worker (`src/worker/index.js`) processes that stop accepting new work and drain active HTTP requests / in-flight jobs cleanly on `SIGINT` and `SIGTERM`.
- **Observability & Interactive 3D Control Plane**: Single-line structured JSON logs with `X-Request-Id` correlation, `/health` DB probe, enriched `/api/metrics`, Prometheus `/metrics`, live `/openapi.yaml`, and a React + Tailwind + Three.js operational dashboard featuring a 3D pipeline scene, interactive Failure Lab simulator, job inspector drawer, worker fleet monitor, and DLQ triage workbench.

---

## System Architecture

```mermaid
flowchart LR
    UI["React + Vite + Three.js Console<br/>(client/)"] -->|REST + HttpOnly Cookie| API["Express 5 API<br/>(src/server.js)"]
    API -->|Prisma 7 + pg Pool| PG[("PostgreSQL 16<br/>Job / DeadLetterJob / worker / User / Session")]
    W1["Worker Pool N (WORKER_CONCURRENCY)<br/>(src/worker/index.js)"] -->|FOR UPDATE SKIP LOCKED<br/>Lease Renewal & Reaper| PG
    API -->|/metrics, /health, JSON logs| OBS["Prometheus & Structured Logs"]
    W1 -->|Worker lifecycle JSON logs| OBS
```

### Repository Structure

```text
QueueForge/
├── .github/workflows/ci.yml   # CI: Postgres 16 integration tests, client build, npm audit, Docker builds
├── docker-compose.yml         # postgres + migrate + api + horizontally scalable worker stack
├── .env.docker.example        # Docker Compose environment template
├── docs/
│   ├── ARCHITECTURE.md        # Sequence, ER, and state-machine diagrams + failure runbook
│   ├── openapi.yaml           # OpenAPI 3.0.3 API specification
│   └── SECURITY_AUDIT.md      # Adversarial security audit report (SEC-01..SEC-16)
├── server/
│   ├── Dockerfile             # Multi-stage node:22-slim image (migrator, api, worker)
│   ├── prisma/                # Schema & forward-only PostgreSQL migrations
│   ├── src/
│   │   ├── config/            # Startup env validator, Prisma 7 pg pool, JWT, CORS, cookies
│   │   ├── middleware/        # Auth, RBAC, Zod validation, requestId, rateLimit, errorHandler
│   │   ├── modules/           # auth, users, jobs, dlq, workers, metrics
│   │   ├── scripts/           # Idempotent seedAdmin.js bootstrap script
│   │   ├── utils/             # logger, pagination, telemetry, tokenHash, ApiError, sleep
│   │   └── worker/            # Decoupled worker runner, timeout wrapper & job processor
│   └── tests/                 # Unit, API, concurrency scale, crash/fencing & hardening tests
└── client/                    # React 19 + Vite + Tailwind + Three.js operational dashboard
```

---

## REST API Endpoints

| Method & Path | Access | Purpose |
|---|---|---|
| `GET /` | Public | API readiness banner |
| `GET /health` | Public | PostgreSQL connectivity probe (`200 ok` / `503 degraded`) |
| `GET /openapi.yaml`, `GET /api/docs/openapi.yaml` | Public | Cached OpenAPI 3.0.3 YAML specification |
| `POST /api/auth/register` | Public (Auth limiter) | Register `DEVELOPER` user, issue access JWT + `HttpOnly` refresh cookie |
| `POST /api/auth/login` | Public (Auth limiter) | Authenticate credentials and create SHA-256 `Session` |
| `POST /api/auth/refresh` | Refresh Cookie (Auth limiter) | Rotate refresh token with reuse-detection family revocation |
| `POST /api/auth/logout` | Refresh Cookie (Auth limiter) | Revoke active session and clear cookie |
| `GET /api/users/me` | `DEVELOPER`, `ADMIN` | Fetch authenticated user profile |
| `PATCH /api/users/me` | `DEVELOPER`, `ADMIN` | Update profile name/email |
| `PATCH /api/users/change-password` | `DEVELOPER`, `ADMIN` | Verify password, re-hash, and revoke all active sessions |
| `POST /api/jobs` | `DEVELOPER`, `ADMIN` | Enqueue job (`jobName`, validated `payload`, `priority`, `maxAttempts`) |
| `GET /api/jobs` | `DEVELOPER` (own), `ADMIN` (all) | List jobs (bounded `?limit=`, default `100`, max `500`) |
| `GET /api/jobs/:id` | `DEVELOPER` (own), `ADMIN` (all) | Inspect single job (`403` on unowned or peer jobs for `DEVELOPER`) |
| `PATCH /api/jobs/:id/retry` | `DEVELOPER` (own), `ADMIN` (all) | Atomically reset a `FAILED` job to `PENDING` |
| `GET /api/workers` | `ADMIN` | List workers with computed `isHealthy` heartbeat status |
| `GET /api/workers/:id` | `ADMIN` | Inspect single worker node |
| `GET /api/dlq` | `ADMIN` | List archived `DeadLetterJob` records (bounded `?limit=`) |
| `PATCH /api/dlq/:id/replay` | `ADMIN` | Atomically requeue original job and stamp `replayedAt` (`409` if replayed) |
| `DELETE /api/dlq/:id` | `ADMIN` | Permanently delete a DLQ archive entry |
| `GET /api/metrics` | `ADMIN` | JSON queue depth, DLQ counts, worker health, and DB-backed wait latency |
| `GET /metrics` | `ADMIN` (or `METRICS_PUBLIC=true`) | Prometheus `text/plain; version=0.0.4` metrics exposition |

---

## Quick Start

### Option 1: Docker Compose

```bash
cp .env.docker.example .env.docker
# Edit .env.docker and replace POSTGRES_PASSWORD, JWT_SECRET, and JWT_REFRESH_SECRET

docker compose --env-file .env.docker up --build -d

# Scale worker containers horizontally
docker compose --env-file .env.docker up -d --scale worker=3

# Optional: seed an initial ADMIN account
docker compose --env-file .env.docker exec api node src/scripts/seedAdmin.js
```

Verify API health:

```bash
curl http://localhost:5000/health
```

### Option 2: Local Development

#### Prerequisites
- Node.js `>= 22`
- PostgreSQL `16` running locally

#### 1. Backend & Worker (`server/`)

```bash
cd server
npm ci
cp .env.example .env
# Configure DATABASE_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, and ADMIN_* in .env

# Generate Prisma Client & apply migrations
./node_modules/.bin/prisma generate
./node_modules/.bin/prisma migrate deploy

# Seed an ADMIN account (reads ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD from .env)
npm run seed:admin

# Terminal 1: Start Express API (http://localhost:5000)
npm start

# Terminal 2: Start decoupled background worker
npm run worker
```

> On Windows PowerShell, use `.\node_modules\.bin\prisma.cmd` instead of `./node_modules/.bin/prisma`.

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
|---|---|---|
| `PORT` | `5000` | HTTP API listening port |
| `NODE_ENV` | `development` | Set `production` in deployed containers (`Secure` cookies & >= 32-char secret check) |
| `DATABASE_URL` | *Required* | PostgreSQL connection string |
| `DB_POOL_MAX` | `10` | Maximum `pg.Pool` connections per process (clamped `1..100`) |
| `JWT_ACCESS_SECRET` / `JWT_SECRET` | *Required* | `HS256` signing secret for access tokens (distinct from refresh secret) |
| `JWT_REFRESH_SECRET` | *Required* | `HS256` signing secret for refresh tokens |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | Access token TTL |
| `JWT_REFRESH_EXPIRES_IN` | `7d` | Refresh token & cookie TTL |
| `CORS_ORIGIN` | `http://localhost:5173` | Comma-separated allowed browser origins (`credentials: true`) |
| `TRUST_PROXY` | `0` | Express `trust proxy` hops behind reverse proxies |
| `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_WINDOW_MS` | `20` / `900000` | Rate limit for `/api/auth/*` |
| `API_RATE_LIMIT_MAX` / `API_RATE_LIMIT_WINDOW_MS` | `300` / `60000` | Rate limit for remaining `/api/*` routes |
| `WORKER_CONCURRENCY` | `1` | Concurrent execution slots per worker process (`1..50`) |
| `WORKER_POLL_INTERVAL_MS` | `2000` | Poll backoff sleep when queue is empty |
| `JOB_LEASE_DURATION_MS` | `30000` | Claim lease duration before reaper reclamation |
| `LEASE_RENEWAL_INTERVAL_MS` | `5000` | Heartbeat renewal interval for in-flight jobs |
| `REAPER_INTERVAL_MS` | `10000` | Expired-lease scan interval |
| `JOB_EXECUTION_TIMEOUT_MS` / `MAX_JOB_TIMEOUT_MS` | `30000` / `60000` | Default timeout & upper cap on `payload.timeoutMs` (`100..60000` ms) |
| `MAX_JOB_DELAY_MS` | `10000` | Upper cap on simulated job `payload.delayMs` (`0..10000` ms) |
| `WORKER_STALE_THRESHOLD_MS` | `15000` | Heartbeat age threshold for `isHealthy` and `staleWorkers` |
| `LOG_LEVEL` | `info` (`silent` in test) | Minimum JSON log level (`debug`, `info`, `warn`, `error`, `silent`) |
| `METRICS_PUBLIC` | `false` | Set `true` to permit unauthenticated scraping on `GET /metrics` |
| `ADMIN_NAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | *Required for seed* | Credentials read by `npm run seed:admin` |
| `VITE_API_URL` | `http://localhost:5000` | API base URL used by `client/` |

---

## Testing & Verification

Run the full PostgreSQL-backed test suite (`node --test --test-concurrency=1 tests/*.test.js`):

```bash
cd server
npm test
```

Build the production frontend bundle:

```bash
cd client
npm run build
```

Further reading:
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Internal architecture, schema ER diagram, state machine, and operations runbook
- [docs/openapi.yaml](docs/openapi.yaml) — OpenAPI 3.0.3 schema specification
- [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md) — Security findings and hardening audit
