# QueueForge

**QueueForge** is a PostgreSQL-backed distributed background job processing engine and operational control plane built with Node.js, Express 5, Prisma 7, PostgreSQL 16, and React. It demonstrates how production-grade job queues work internally without relying on Redis or external message brokers.

---

## Core Engineering Capabilities

- **Lock-Free Concurrent Claiming (`FOR UPDATE SKIP LOCKED`)**: Single-statement CTE claiming ready `PENDING` jobs (`nextRunAt <= NOW()`) ordered by `priority DESC, createdAt ASC`, guaranteeing zero duplicate claims across concurrent worker instances and multi-slot concurrency pools.
- **Fenced Leases & Crash Recovery**: Claiming atomically records `workerId`, `lockedAt`, `leaseExpiresAt`, increments `attempts` + `totalAttempts`, and bumps a monotonic `leaseVersion` fencing token. In-flight jobs periodically renew their lease, a background reaper reclaims expired leases from crashed workers, and stale workers are fenced out on `renewJobLease`, `completeJob`, and `failJob`.
- **Full-Jitter Exponential Backoff**: Failed jobs with remaining attempts are rescheduled via `nextRunAt = NOW() + max(1, floor(random() * min(900000, 5000 * 2^(attempt - 1))))`, preventing retry storms during downstream outages.
- **Archive Dead-Letter Queue (DLQ)**: Exhausted jobs transition to `FAILED` (retained in `Job`) alongside an immutable `DeadLetterJob` snapshot linked via `originalJobId` (`ON DELETE RESTRICT`). Replaying a DLQ entry atomically resets the original `Job` (`attempts = 0`, preserving `totalAttempts` and `id`) and stamps `replayedAt` (rejecting duplicate concurrent replays with `409 Conflict`).
- **Hardened Auth, Session Rotation & RBAC**: `bcrypt` password hashing, short-lived `HS256` access JWTs (`15m`), `httpOnly; SameSite=Strict` refresh cookies backed by SHA-256 hashed `Session` rows, atomic compare-and-set rotation with full family revocation on token reuse, `DEVELOPER` job ownership scoping, `ADMIN`-only operational/DLQ endpoints, `helmet`, explicit credentialed CORS, and rate limiting.
- **Decoupled Processes & Graceful Shutdown**: Independent HTTP API (`src/server.js`) and scalable Worker (`src/worker/index.js`) entrypoints draining HTTP connections and in-flight jobs on `SIGINT`/`SIGTERM`.
- **Observability**: Dependency-free single-line JSON structured logging with `X-Request-Id` correlation, enriched `GET /api/metrics`, worker heartbeat `isHealthy` evaluation, `GET /health` DB probe, and Prometheus `GET /metrics` exposition.

---

## Repository Layout

```text
QueueForge/
├── .github/workflows/ci.yml   # GitHub Actions CI (Postgres 16 tests + Docker builds)
├── docker-compose.yml         # postgres + migrate + api + scalable worker stack
├── .env.docker.example        # Docker Compose environment template
├── docs/
│   ├── ARCHITECTURE.md        # System, ER, state machine diagrams & recovery runbook
│   └── openapi.yaml           # OpenAPI 3.0.3 API specification
├── server/
│   ├── Dockerfile             # Multi-stage node:22-slim (migrator, api, worker)
│   ├── prisma/                # Schema & forward-only SQL migrations
│   ├── src/
│   │   ├── config/            # Prisma 7 adapter, JWT, CORS, cookies
│   │   ├── middleware/        # Auth, RBAC, Zod validate, requestId, rateLimit, error
│   │   ├── modules/           # auth, users, jobs, dlq, workers, metrics
│   │   ├── scripts/           # seedAdmin.js bootstrap
│   │   ├── utils/             # logger, telemetry, tokenHash, ApiError, sleep
│   │   └── worker/            # Standalone worker runner, concurrency pool & processor
│   └── tests/                 # 40+ unit, API, concurrency, failure-injection & health tests
└── client/                    # React + Vite + Tailwind operational dashboard
```

---

## Quick Start

### Option 1: Docker Compose (Recommended)

```bash
cp .env.docker.example .env
# Edit .env and replace placeholder secrets & passwords
docker compose --env-file .env up --build -d

# Optional: scale workers horizontally
docker compose --env-file .env up -d --scale worker=3

# Bootstrap an initial ADMIN user inside the api container
docker compose exec api node src/scripts/seedAdmin.js
```

Verify health:

```bash
curl http://localhost:5000/health
```

### Option 2: Local Development

#### Prerequisites
- Node.js `>= 22`
- PostgreSQL `16` running locally

#### 1. Backend Setup (`server/`)

```bash
cd server
npm ci
cp .env.example .env
# Update DATABASE_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, and ADMIN_* in .env

# Generate Prisma Client & apply migrations
./node_modules/.bin/prisma generate
./node_modules/.bin/prisma migrate deploy

# Seed an ADMIN account (reads ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD from .env)
npm run seed:admin

# Terminal 1: Start HTTP API
npm start

# Terminal 2: Start background worker process
npm run worker
```

> On Windows PowerShell, use `.\node_modules\.bin\prisma.cmd` in place of `./node_modules/.bin/prisma`.

#### 2. Frontend Setup (`client/`)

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
| `NODE_ENV` | `development` | Set `production` in deployed containers (`Secure` cookies) |
| `DATABASE_URL` | *Required* | PostgreSQL connection string |
| `JWT_ACCESS_SECRET` | *Required* | Signing secret for `HS256` access JWTs |
| `JWT_REFRESH_SECRET` | *Required* | Signing secret for `HS256` refresh JWTs |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | Access token TTL |
| `JWT_REFRESH_EXPIRES_IN` | `7d` | Refresh token & cookie TTL |
| `CORS_ORIGIN` | `http://localhost:5173` | Comma-separated allowed browser origins (`credentials: true`) |
| `TRUST_PROXY` | *Unset* | Express `trust proxy` hops behind reverse proxies (`1` in Docker/Nginx) |
| `AUTH_RATE_LIMIT_MAX` | `20` | Max requests per IP on `/api/auth` per window |
| `AUTH_RATE_LIMIT_WINDOW_MS` | `900000` | Auth rate-limit window in ms (15 min) |
| `API_RATE_LIMIT_MAX` | `300` | Max requests per IP on `/api` per window |
| `API_RATE_LIMIT_WINDOW_MS` | `60000` | General API rate-limit window in ms (1 min) |
| `WORKER_CONCURRENCY` | `1` | Concurrent job slots per worker process (clamped `1..50`) |
| `WORKER_POLL_INTERVAL_MS` | `2000` | Sleep duration when no ready jobs are available |
| `JOB_LEASE_DURATION_MS` | `30000` | Claim lease validity window before reaper reclamation |
| `LEASE_RENEWAL_INTERVAL_MS` | `5000` | In-flight job lease heartbeat renewal interval |
| `REAPER_INTERVAL_MS` | `10000` | Periodic expired-lease reaper scan interval |
| `JOB_EXECUTION_TIMEOUT_MS` | `30000` | Default per-job execution timeout (`payload.timeoutMs` overrides) |
| `WORKER_STALE_THRESHOLD_MS` | `15000` | Heartbeat age threshold for `isHealthy` / `staleWorkers` |
| `LOG_LEVEL` | `info` (`silent` in test) | Minimum JSON log level (`debug`, `info`, `warn`, `error`, `silent`) |
| `METRICS_PUBLIC` | `false` | Set `true` to allow unauthenticated Prometheus scraping on `GET /metrics` |
| `ADMIN_NAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | *Required for seed* | Credentials used by `npm run seed:admin` |
| `VITE_API_URL` | `http://localhost:5000` | Base API URL consumed by `client/` |

---

## Database Migrations & Testing

### Prisma Workflow

```bash
cd server
./node_modules/.bin/prisma migrate status
./node_modules/.bin/prisma migrate deploy
./node_modules/.bin/prisma generate
```

### Automated Test Suite

```bash
cd server
npm test
```

Runs `node --test --test-concurrency=1 tests/*.test.js` covering:
- **Unit & Middleware**: `errorHandler` (`ZodError`, Prisma `P2002`/`P2025`/`P2003`/`P2039`, sanitized 500s), `authenticate`, Zod schemas, full-jitter backoff math, and malformed API inputs.
- **API & Auth/RBAC**: Cookie flags, SHA-256 `Session` hashing, atomic rotation + family reuse revocation, `change-password` session invalidation, `DEVELOPER` vs `ADMIN` RBAC, `helmet`, credentialed CORS, and rate limiting.
- **PostgreSQL Queue Reliability & Scale**: 100 mixed-priority jobs across 4 concurrent workers (12 slots), mid-job crash + zombie fencing, retry exhaustion + `RESTRICT` Archive DLQ, concurrent two-Admin replay race (`200` vs `409`), and multi-DLQ replay history.
- **Worker Lifecycle & Observability**: Per-job timeouts, graceful shutdown draining, `/health`, `X-Request-Id` + structured JSON events, enriched `/api/metrics`, `isHealthy`, and Prometheus `/metrics`.

---

## API Documentation

- OpenAPI 3.0.3 specification: [docs/openapi.yaml](docs/openapi.yaml) (also served live at `GET /openapi.yaml`).
- Architecture & runbook: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
