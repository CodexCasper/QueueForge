# QueueForge — Adversarial Security & Production-Readiness Audit

**Repository:** `E:\Projects\QueueForge\queueforge-antigravity` (`feature/antigravity-queueforge`)  
**Scope:** `server/`, `client/`, `server/Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`, and Git tracked files (`git ls-files`)  
**Mode:** Read-only static and architectural audit (no source files modified)

---

## Executive Summary

QueueForge implements strong core security and reliability primitives across several critical paths:
- **SQL Injection Resistance:** All raw PostgreSQL queries in `server/src/modules/jobs/jobs.repository.js` (`claimNextJob`, `renewJobLease`, `failJob`, `reclaimExpiredJobs`), `server/src/modules/dlq/dlq.repository.js` (`replayDLQJob`), and `server/src/app.js` (`/health`) use Prisma tagged template literals (``$queryRaw`...` `` / ``$executeRaw`...` ``) with parameterized bindings and no `$queryRawUnsafe` calls.
- **Session & Refresh Token Architecture:** Refresh tokens are SHA-256 hashed (`Session.tokenHash`), grouped by `familyId`, rotated atomically via compare-and-set inside `prisma.$transaction` (`auth.repository.js:49-69`), and revocable as an entire family on reuse detection. Passwords use `bcrypt` (`10` rounds), and `changePassword` atomically revokes all active user sessions in a transaction (`user.repository.js:75-88`).
- **Frontend Security:** `client/src/api/client.js` stores the access token strictly in JS memory (no `localStorage`/`sessionStorage`), sends `credentials: "include"`, uses a single-flight `inFlightRefresh` mutex to prevent concurrent `401` refresh races, and `client/src/components/ui/JsonView.jsx` renders JSON safely without `dangerouslySetInnerHTML`.
- **Container Hardening:** `server/Dockerfile` runs `migrator`, `api`, and `worker` as non-root `USER node` with `STOPSIGNAL SIGTERM`.

However, this audit identified **1 Critical**, **4 High**, **6 Medium**, **4 Low**, and **3 Informational** issues spanning default container secrets, trust-proxy IP spoofing, deleted-owner IDOR (`createdById: null`), worker slot starvation DoS (`timeoutMs` / `delayMs`), unbounded list queries, missing startup env fail-fast checks, and tracked repository artifacts.

---

## Findings Summary Table

| ID | Severity | Title | Location |
|---|---|---|---|
| SEC-01 | Critical | Hardcoded fallback JWT & DB secrets in `docker-compose.yml` without startup validation | `docker-compose.yml:6-8,53-54`, `server/src/config/jwt.js:7-36` |
| SEC-02 | High | `TRUST_PROXY=1` on host-exposed API port allows `X-Forwarded-For` rate-limit bypass & IP spoofing | `docker-compose.yml:48,58`, `server/src/app.js:29-32` |
| SEC-03 | High | PostgreSQL port `5432` bound to all host interfaces (`0.0.0.0`) with default password | `docker-compose.yml:6-10` |
| SEC-04 | High | Legacy/orphaned job IDOR via `createdById: null` wildcard combined with `onDelete: SetNull` | `server/src/modules/jobs/jobs.service.js:13-21,39-41`, `server/prisma/schema.prisma:51` |
| SEC-05 | High | Worker fleet starvation DoS via unbounded `payload.delayMs` / `payload.timeoutMs` overrides | `server/src/worker/worker.js:63-69`, `server/src/worker/processor.js:26-31`, `jobs.validation.js:10` |
| SEC-06 | High | Unbounded `GET` list queries (`findMany()`) expose Node heap & DB to memory exhaustion DoS | `jobs.repository.js:36-43`, `dlq.repository.js:51-57`, `workers.repository.js:53-59` |
| SEC-07 | Medium | Missing JWT `tokenType`/`iss`/`aud` claims and lack of `JWT_ACCESS_SECRET !== JWT_REFRESH_SECRET` enforcement | `server/src/config/jwt.js:7-36`, `auth.services.js:32-40` |
| SEC-08 | Medium | Unrestricted `payload` JSONB depth/size/prototype-keys (`z.object({}).passthrough()`) & `logger.js` plain `{}` copy | `jobs.validation.js:10`, `server/src/app.js:37`, `server/src/utils/logger.js:27-38` |
| SEC-09 | Medium | Refresh cookie missing `path: "/api/auth"`, leaking refresh JWTs on non-auth requests | `server/src/config/cookies.js:4-8` |
| SEC-10 | Medium | Missing `pg.Pool` pool-size/timeout limits and missing startup `DATABASE_URL` validation | `server/src/config/prisma.js:4-10` |
| SEC-11 | Medium | Decoupled worker execution telemetry never reaches API process (`avgExecutionDurationMs`/`avgQueueWaitMs` return `0`) | `telemetry.js:1-37`, `worker.js:222,284`, `metrics.repository.js:108` |
| SEC-12 | Medium | GitHub Actions CI does not build `client/` or run dependency/security checks (`npm audit`) | `.github/workflows/ci.yml:13-108` |
| SEC-13 | Low | Stateless access tokens remain valid up to `15m` after `changePassword` or `logout` | `auth.middleware.js:16-23`, `user.repository.js:75-88` |
| SEC-14 | Low | Expired/revoked rows in `Session` table are never pruned | `auth.repository.js:27-93` |
| SEC-15 | Low | `/openapi.yaml` reads file synchronously on every request (`fs.readFileSync`) and `worker` lacks Compose `HEALTHCHECK` | `server/src/app.js:84-93`, `docker-compose.yml:76-95` |
| SEC-16 | Low | In-memory `express-rate-limit` store & redundant `/api` + `/api/auth` limiter stacking | `rateLimit.middleware.js:9-53`, `server/src/app.js:95-96` |
| INFO-01 | Informational | 207 AI skill files, `.docx` specs, and empty Postman config tracked in `git ls-files` | Repository root, `server/.agents/`, `server/.claude/`, `server/.windsurf/` |
| INFO-02 | Informational | `METRICS_PUBLIC=true` flag completely disables authentication on `/metrics` | `server/src/app.js:41-53` |
| INFO-03 | Informational | Static client deployment assumes reverse-proxy/meta CSP & CORS origin parity | `client/index.html`, `server/src/config/cors.js:8-20` |

---

## Critical

### SEC-01 — Hardcoded Fallback JWT & Database Secrets in `docker-compose.yml` Without Startup Fail-Fast Validation
- **Locations:**
  - `docker-compose.yml:6-8,34,52-54,89`
  - `server/src/config/jwt.js:7-36`
  - `server/src/server.js:1-16`
- **Details:**
  `docker-compose.yml` defines fallback placeholder secrets with `:-` instead of required `:?` parameter expansion:
  - `JWT_ACCESS_SECRET: ${JWT_ACCESS_SECRET:-change_me_access_secret_before_production}`
  - `JWT_REFRESH_SECRET: ${JWT_REFRESH_SECRET:-change_me_refresh_secret_before_production}`
  - `POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-queueforge_dev_password}`
  Meanwhile, neither `server/src/server.js` nor `server/src/config/jwt.js` validates at startup that `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` are set, non-placeholder, and distinct (`>= 32` characters).
- **Exploit Scenario:**
  If the stack is launched in production without explicitly populating `.env` (or if an operator accidentally starts with unset env vars), the API boots silently with `NODE_ENV=production` using `change_me_access_secret_before_production`. An attacker can sign an arbitrary `HS256` token `{ "id": "<any>", "role": "ADMIN" }` locally and immediately access `GET /api/dlq`, `PATCH /api/dlq/:id/replay`, `DELETE /api/dlq/:id`, `GET /api/workers`, `GET /api/metrics`, and all user jobs.
- **Remediation:**
  1. Replace `:-` fallbacks on secrets in `docker-compose.yml` with `:?` errors (e.g., `${JWT_ACCESS_SECRET:?JWT_ACCESS_SECRET must be set}`).
  2. Add a shared `server/src/config/env.js` bootstrap module imported at the top of `server.js` and `worker/index.js` that fails fast on boot if `DATABASE_URL`, `JWT_ACCESS_SECRET`, or `JWT_REFRESH_SECRET` is missing, shorter than 32 characters (in non-test environments), equal to known placeholders, or if `JWT_ACCESS_SECRET === JWT_REFRESH_SECRET`.

---

## High

### SEC-02 — `TRUST_PROXY=1` Combined with Host-Exposed Port `5000` Enables Rate-Limit Bypass & IP Spoofing
- **Locations:**
  - `docker-compose.yml:47-48,58` (`ports: "${PORT:-5000}:${PORT:-5000}"` and `TRUST_PROXY: ${TRUST_PROXY:-1}`)
  - `server/src/app.js:29-32` (`app.set("trust proxy", ...)`)
  - `server/src/middleware/rateLimit.middleware.js:25-53`
  - `server/src/modules/auth/auth.controller.js:15-18` (`ipAddress: req.ip`)
- **Details:**
  Enabling `trust proxy = 1` instructs Express to trust the client-supplied `X-Forwarded-For` header. However, `docker-compose.yml` exposes port `5000` directly on the host (`0.0.0.0:5000`) with no mandatory reverse proxy stripping untrusted `X-Forwarded-For` headers.
- **Exploit Scenario:**
  An attacker sends credential-stuffing requests directly to `http://<host>:5000/api/auth/login` while incrementing `X-Forwarded-For: 10.0.0.1`, `10.0.0.2`, etc. Express sets `req.ip` to the spoofed header value, bypassing the 20 req/15 min `createAuthLimiter` brute-force protection and polluting `Session.ipAddress` audit logs.
- **Remediation:**
  Bind `api` in `docker-compose.yml` to `127.0.0.1:${PORT:-5000}:${PORT:-5000}` behind a reverse proxy (or omit host port binding behind an edge proxy) and default `TRUST_PROXY` to unset/`false` unless deployed strictly behind a trusted proxy CIDR (`TRUST_PROXY=loopback,uniquelocal`).

### SEC-03 — PostgreSQL Port `5432` Bound on All Host Interfaces (`0.0.0.0`)
- **Location:** `docker-compose.yml:9-10` (`ports: - "${POSTGRES_PORT:-5432}:5432"`)
- **Details:**
  Docker port mapping without a bind address publishes `5432` on `0.0.0.0` (bypassing `ufw` on standard Linux Docker hosts). Combined with the fallback password `queueforge_dev_password` (line 7), any host on the network can attempt direct database connections.
- **Remediation:**
  Bind Postgres to localhost only (`"127.0.0.1:${POSTGRES_PORT:-5432}:5432"`) or remove `ports:` in production so only containers on the internal Compose bridge network can reach `postgres:5432`.

### SEC-04 — Cross-Tenant IDOR on Orphaned Jobs (`createdById: null` + `onDelete: SetNull`)
- **Locations:**
  - `server/src/modules/jobs/jobs.service.js:13-21` (`assertCanAccess`) and `39-41` (`getAllJobs`)
  - `server/prisma/schema.prisma:51` (`createdBy User? @relation("JobCreator", fields: [createdById], references: [id], onDelete: SetNull)`)
- **Details:**
  `assertCanAccess` allows access whenever `job.createdById` is falsy:
  ```js
  if (job.createdById && job.createdById !== user.id) {
      throw new ApiError(403, "You are not allowed to access this job");
  }
  ```
  And `getAllJobs` queries `OR: [{ createdById: user.id }, { createdById: null }]`. Meanwhile, `schema.prisma:51` defines `onDelete: SetNull` on `User`.
- **Exploit Scenario:**
  When an `ADMIN` or another developer account is deleted from `User`, PostgreSQL sets `createdById = NULL` on all jobs they created (including `webhook.stripe.*`, password-reset emails, or billing payloads). Any `DEVELOPER` user can immediately list all those orphaned jobs via `GET /api/jobs`, read their JSONB payloads via `GET /api/jobs/:id`, and replay failures via `PATCH /api/jobs/:id/retry`.
- **Remediation:**
  Restrict `DEVELOPER` access strictly to `job.createdById === user.id` (requiring `ADMIN` to inspect/retry unowned legacy jobs), or backfill/reassign unowned jobs to a system admin ID and migrate `createdById` ownership policy away from public visibility on `null`.

### SEC-05 — Authenticated Worker Fleet Starvation DoS via Unbounded `delayMs` and `timeoutMs`
- **Locations:**
  - `server/src/modules/jobs/jobs.validation.js:10` (`payload: z.object({}).passthrough()`)
  - `server/src/worker/worker.js:63-69` (`resolveJobTimeoutMs`) & `235-260` (lease renewal)
  - `server/src/worker/processor.js:25-31` (`payload.delayMs`)
- **Details:**
  `createJobSchema` does not restrict keys inside `payload`, and `resolveJobTimeoutMs` accepts any positive integer `payload.timeoutMs` without an upper ceiling. `processor.js` sleeps for `payload.delayMs` (again without an upper bound). During execution, `leaseRenewalInterval` keeps renewing the job's lease every `5s`.
- **Exploit Scenario:**
  1. **Fleet Starvation:** Any authenticated `DEVELOPER` submits `N` jobs (`N = total worker concurrency slots`) with `{"delayMs": 2147483647, "timeoutMs": 2147483647}`. Every worker slot sleeps for ~24.8 days while continuously renewing its lease, halting all legitimate background jobs across the system.
  2. **32-bit Timer Overflow (`> 2147483647`):** Passing `timeoutMs: 3000000000` overflows Node's 32-bit signed `setTimeout` limit (`TimeoutOverflowWarning`), clamping timeout to `1ms` and causing false retries/DLQ noise.
- **Remediation:**
  1. Cap `resolveJobTimeoutMs` to a strict ceiling (e.g., `MAX_JOB_TIMEOUT_MS = 300_000` / 5 minutes) and clamp `delayMs` inside `processor.js` (or disable `delayMs`/`timeoutMs` overrides outside `NODE_ENV !== "production"`).
  2. Keep control metadata out of user-supplied `payload` in real handlers.

### SEC-06 — Unbounded List Endpoints Allow Database & Memory Exhaustion DoS
- **Locations:**
  - `server/src/modules/jobs/jobs.repository.js:36-43` (`findAll`)
  - `server/src/modules/dlq/dlq.repository.js:51-57` (`findAll`)
  - `server/src/modules/workers/workers.repository.js:53-59` (`findAllWorkers`)
- **Details:**
  `GET /api/jobs`, `GET /api/dlq`, and `GET /api/workers` invoke `findMany()` with no `take` limit, cursor, or pagination parameters, returning full JSONB `payload` and `lastError` / `failureReason` blobs for every historical record in Postgres.
- **Exploit Scenario:**
  After sustained queue usage (e.g., 50k completed jobs with 50 KB payloads ≈ 2.5 GB), a single `GET /api/jobs` request (even by an authenticated `DEVELOPER`, or automatically on every 2s dashboard poll in `useConsoleData.js`) triggers massive Postgres I/O and crashes the Node API server with `ERR_STRING_TOO_LONG` or V8 OOM.
- **Remediation:**
  Add `limit` / `cursor` (or `page`) query parameters validated by Zod (`limit` default `50`, max `100`–`200`), use `take` + `skip`/cursor in Prisma, and consider excluding heavy `payload` / stack columns from list projections where detail views already call `GET /api/jobs/:id`.

---

## Medium

### SEC-07 — Missing JWT Type Separation (`tokenType`/`iss`/`aud`) & Distinct-Secret Startup Check
- **Locations:**
  - `server/src/config/jwt.js:7-36`
  - `server/src/modules/auth/auth.services.js:32-38`
  - `server/src/middleware/auth.middleware.js:14-21`
- **Details:**
  Both access tokens (`{ id, role }`) and refresh tokens (`{ id, familyId, jti }`) omit `tokenType`, `iss`, and `aud` claims. Additionally, `jwt.js` does not verify `JWT_ACCESS_SECRET !== JWT_REFRESH_SECRET` at boot. Note also `auth.middleware.js:14` parses `authHeader.split(" ")[1]` rather than checking exact two-token bearer format.
- **Exploit Scenario:**
  If an environment misconfiguration sets `JWT_ACCESS_SECRET` equal to `JWT_REFRESH_SECRET`, a leaked refresh token verifies as a valid access token in `verifyAccessToken()` (`req.user.id` is populated; currently `authorize()` blocks it because `role` is undefined, but any route using `authenticate` without `authorize` would accept it).
- **Remediation:**
  Enforce `JWT_ACCESS_SECRET !== JWT_REFRESH_SECRET` at startup, include `{ typ: "access" }` / `{ typ: "refresh" }` plus `issuer: "queueforge-api"` / `audience` in `jwt.sign` & `jwt.verify`, and validate `req.user.role` inside `authenticate`.

### SEC-08 — Unbounded `payload` Nesting/Size & Plain `{}` Copy in Structured Logger
- **Locations:**
  - `server/src/modules/jobs/jobs.validation.js:10` (`payload: z.object({}).passthrough()`)
  - `server/src/app.js:37` (`app.use(express.json())` relies on implicit `100kb` default)
  - `server/src/utils/logger.js:27-38` (`serializeMeta` copies `Object.entries(meta)` into `{}`)
- **Details:**
  `createJobSchema` accepts arbitrarily deep JSON objects (`{ a: { b: ... } }`) and prototype-named keys (`"__proto__"`, `"constructor"`, `"prototype"`). While `JSON.parse` treats `"__proto__"` as an own data property rather than mutating global `Object.prototype`, passing user strings/objects into `clean[key] = value` on a normal `{}` prototype object (`logger.js:27-33`) triggers `__proto__` setter semantics on `clean` if `key === "__proto__"`.
- **Remediation:**
  1. Explicitly set `app.use(express.json({ limit: "100kb" }))` in `app.js`.
  2. Add a recursive Zod `.refine()` on `payload` in `jobs.validation.js` limiting nesting depth (e.g., `<= 10`), serialized byte size (e.g., `<= 64 KB`), and rejecting `"__proto__"`, `"constructor"`, and `"prototype"` keys.
  3. Use `Object.create(null)` or `Object.defineProperty` / skip `"__proto__"` inside `logger.js` `serializeMeta`.

### SEC-09 — Refresh Cookie Missing `path: "/api/auth"` Scoping
- **Location:** `server/src/config/cookies.js:4-8` (`getCookieOptions`)
- **Details:**
  `setRefreshCookie` and `clearRefreshCookie` omit `path`, so Express defaults `Path=/`. Consequently, browsers transmit the `refreshToken` cookie on every `/api/jobs`, `/api/workers`, `/api/dlq`, `/api/metrics`, `/health`, and `/openapi.yaml` request—not only `/api/auth`.
- **Remediation:**
  Add `path: "/api/auth"` to `getCookieOptions()` in `server/src/config/cookies.js` (keep identical options in `clearRefreshCookie` so browsers clear it reliably).

### SEC-10 — Unconfigured `pg.Pool` Limits & Missing Startup `DATABASE_URL` Validation
- **Location:** `server/src/config/prisma.js:4-10`
- **Details:**
  `new PrismaPg({ connectionString: process.env.DATABASE_URL })` relies on `pg.Pool` defaults (`max: 10`, no `connectionTimeoutMillis`, no `statement_timeout`) and does not validate `DATABASE_URL` presence before serving requests or starting workers. With `worker` containers scaling (`--scale worker=N`) alongside `api` containers, default pool settings lack predictable backpressure and connection bounds.
- **Remediation:**
  Instantiate an explicit `pg.Pool` (`max`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 5000`) configurable via env vars (`PG_POOL_MAX`) and validate `DATABASE_URL` during startup.

### SEC-11 — Decoupled Worker Process Telemetry Is Isolated From API `/api/metrics`
- **Locations:**
  - `server/src/utils/telemetry.js:1-37`
  - `server/src/worker/worker.js:222,284` (`telemetry.recordQueueWait`, `telemetry.recordExecutionDuration`)
  - `server/src/modules/metrics/metrics.repository.js:108,134-135` (`getTelemetry()`)
- **Details:**
  In Phase 3/6 decoupled mode (`api` and `worker` running in separate OS processes or Docker containers), `worker` records queue wait and execution duration into its own local module `state` inside `telemetry.js`, while `GET /api/metrics` and `GET /metrics` read `telemetry.js` inside the API process—always returning `0 ms` in production.
- **Remediation:**
  Persist lightweight timing columns (`startedAt` / `completedAt` or rolling durations on `Job` / a small metrics rollup) in PostgreSQL so `GET /api/metrics` aggregates true fleet-wide latencies across all worker containers.

### SEC-12 — CI Pipeline Omits `client/` Build & Dependency Vulnerability Audits
- **Location:** `.github/workflows/ci.yml:13-108`
- **Details:**
  GitHub Actions runs `server/` tests (`npm test`) and builds Docker images, but never installs/builds `client/` (`npm ci && npm run build`) nor runs `npm audit --audit-level=high`. Breaking frontend changes or vulnerable packages can merge to `main` undetected.
- **Remediation:**
  Add a `frontend` CI job (`working-directory: client`, `npm ci && npm run build`) and dependency audit checks for both `server/` and `client/`.

---

## Low

### SEC-13 — Stateless Access Tokens Remain Valid Up to `15m` After `changePassword` or `logout`
- **Locations:** `server/src/middleware/auth.middleware.js:16-23`, `server/src/modules/users/user.repository.js:75-88`
- **Details:**
  While `changePassword` revokes all DB refresh sessions and clears the refresh cookie, `authenticate` only verifies the JWT signature and expiry (`15m`), without validating an active session ID or `tokenVersion` on `User`.
- **Remediation:**
  Embed a `tokenVersion` integer on `User` (and/or `sid` in access claims) or accept the bounded `15m` window if strict stateless `authenticate` performance is desired (optionally check a short-TTL cache or `User.tokenVersion` on sensitive routes like `change-password` and `dlq`).

### SEC-14 — Unbounded `Session` Table Growth (No Expired/Revoked Session Pruning)
- **Location:** `server/src/modules/auth/auth.repository.js:27-93`
- **Details:**
  Every login and refresh rotation inserts a new `Session` row (`expiresAt` = 7 days), and expired/revoked rows are never deleted. Over months of automated refreshes (`2s` polling + multi-tab refreshes), `Session` grows monotonically.
- **Remediation:**
  Add a cleanup query (`prisma.session.deleteMany({ where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] } })`) inside the existing worker reaper loop or a periodic maintenance job.

### SEC-15 — Synchronous `fs.readFileSync` on `/openapi.yaml` & Missing `worker` Compose Healthcheck
- **Locations:** `server/src/app.js:84-93`, `docker-compose.yml:76-95`
- **Details:**
  1. `GET /openapi.yaml` and `GET /api/docs/openapi.yaml` read `docs/openapi.yaml` synchronously from disk on every request (`fs.readFileSync`), blocking the Node event loop under concurrent requests.
  2. The `worker` service in `docker-compose.yml` has no `healthcheck` (unlike `postgres` and `api`), leaving stalled/loop-broken workers undetectable by container orchestration.
- **Remediation:**
  Cache the OpenAPI YAML contents once at module load (or serve via `res.sendFile`), and add a lightweight file-touch or DB-heartbeat healthcheck command on the `worker` container.

### SEC-16 — Per-Instance In-Memory Rate Limiter & Double Middleware Counting on `/api/auth`
- **Locations:** `server/src/middleware/rateLimit.middleware.js:9-53`, `server/src/app.js:95-96`
- **Details:**
  1. `express-rate-limit` defaults to an in-memory store, so horizontal API replicas each maintain independent counters (`effective limit = N_replicas * limit`).
  2. Mounting `createApiLimiter()` on `/api` before `app.use("/api/auth", createAuthLimiter(), authRoutes)` decrements both counters on every auth call (functional, but couples budgets unexpectedly).
- **Remediation:**
  Scope the general API limiter away from `/api/auth` (or accept separate routes) and document/plug in a shared rate-limit store (e.g., Postgres store or edge WAF/Nginx rate limit) when scaling `api > 1` instance.

---

## Informational

### INFO-01 — Unintended/Non-Runtime Files Tracked in Git (`git ls-files`)
- **Locations:**
  - `server/.agents/` + `server/.claude/` + `server/.windsurf/` (`207` tracked Prisma/CLI skill markdown files) + `server/skills-lock.json`
  - Binary Word specifications: `PRD.docx`, `PRD.updated.docx`, `docs/PRD.updated.docx`
  - Empty/scaffold config: `postman/globals/workspace.globals.yaml`
- **Notes:**
  `server/.dockerignore` correctly excludes `.agents`, `.claude`, `.windsurf`, `skills-lock.json`, `tests`, and `.env*` from Docker images, and `.env` is properly ignored by `.gitignore`. However, removing the 207 agent-skill files and binary `.docx` duplicates from Git tracking will significantly clean up repository history and clone times.

### INFO-02 — `METRICS_PUBLIC=true` Override Disables `/metrics` Authentication
- **Location:** `server/src/app.js:41-53`
- **Details:**
  Setting `METRICS_PUBLIC=true` intentionally bypasses `authenticate` + `authorize("ADMIN")` on Prometheus `GET /metrics` so Prometheus scrapers on private VPC subnets don't need JWT rotation. Ensure `METRICS_PUBLIC` remains unset/`false` whenever `/metrics` is reachable outside an isolated monitoring subnet (and note `server/.env.example:31` documents `# METRICS_PUBLIC=false`).

### INFO-03 — Static Client Security Posture (`client/` & `cors.js`)
- **Locations:** `client/src/api/client.js`, `client/src/components/ui/JsonView.jsx`, `client/index.html`, `server/src/config/cors.js`
- **Details:**
  - **XSS:** Zero instances of `dangerouslySetInnerHTML`, `innerHTML`, or `eval` across `client/src/`. Job names, errors, and JSONB payloads render strictly as escaped React text nodes.
  - **Tokens:** `inMemoryAccessToken` is never persisted to `localStorage` or `sessionStorage`, and `inFlightRefresh` prevents parallel 401 refresh storms.
  - **CORS:** `getAllowedOrigins()` strips `"*"` wildcards and rejects cross-origin browser reads outside `CORS_ORIGIN` while supporting `credentials: true`. Note that requests with no `Origin` header (e.g., `curl`, mobile clients, health probes) are permitted, which is expected for JWT/cookie APIs protected by `SameSite=Strict`. Add strict Content-Security-Policy headers at the frontend static host / CDN layer when deploying `client/dist/`.
