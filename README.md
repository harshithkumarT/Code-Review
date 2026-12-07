# AI Code Review Platform

Asynchronous, multi-tenant AI code review: paste code, upload a file, or connect a GitHub repository and get every pull request reviewed automatically. Reviews are processed by a horizontally scalable worker fleet and pushed to the browser in real time.

[![CI/CD](https://img.shields.io/badge/CI-GitHub_Actions-2088FF?logo=githubactions)](.github/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)

---

## Architecture

```
                    ┌──────────────┐  HTTPS / WSS   ┌───────────────────────────────┐
  Browser (React) ──┤ nginx / CDN  ├───────────────►│  API  (Express 5, N replicas)  │
                    └──────────────┘                │  REST · Socket.io · webhooks   │
                                                    └──────┬──────────────┬─────────┘
   GitHub ── pull_request webhook (HMAC-signed) ──────────►│              │
                                                           │ enqueue      │ pub/sub (socket.io adapter)
                                                           ▼              ▼
                    ┌──────────────┐  jobs   ┌───────────────────────────────────┐
                    │  PostgreSQL  │◄────────┤  Redis: BullMQ queues · cache ·    │
                    │  (source of  │         │  rate limits · socket fan-out      │
                    │   truth)     │         └──────────────┬────────────────────┘
                    └──────▲───────┘                        │
                           │                                ▼
                           │              ┌──────────────────────────────────────┐
                           └──────────────┤  Worker (M replicas)                 │
                                          │  AI provider chain (Gemini → OpenAI) │
                                          │  GitHub PR fetch + review comment    │
                                          │  emits review:updated via Redis      │
                                          └──────────────────────────────────────┘
```

**Lifecycle of a review**
1. `POST /api/reviews` validates input (zod), persists a `queued` row and returns **202 Accepted** with a `Location` header. An `Idempotency-Key` header makes client retries safe.
2. BullMQ job `review-<id>` is enqueued (job id derived from the review id, so no duplicate work).
3. A worker marks it `processing` and calls the AI provider chain with a timeout, exponential backoff with jitter and provider fallback, then validates the model output against a strict schema.
4. The result is stored as `completed` (or `failed` with a reason after the final attempt); caches are invalidated by a namespace version bump.
5. Every state change is published to the owner's (and team's) Socket.io room, so the UI updates live. A scheduled sweeper re-enqueues reviews left behind by crashed workers.

## Features

| Area | Implementation |
|---|---|
| **Auth** | 15-minute access JWT (issuer/audience pinned, `token_version` revocation) plus an opaque refresh token in an `httpOnly` cookie, stored hashed and **rotated on every use with reuse detection** (a replay revokes the whole token family). Logout-all, CSRF origin check on cookie endpoints, bcrypt cost 12 with constant-time login. |
| **Password reset** | Single-use, 30-minute hashed tokens; no account enumeration; all sessions revoked on reset; SendGrid (console transport in development). |
| **Async AI pipeline** | BullMQ with retries, unrecoverable-error classification, stuck-job sweeper, idempotent processors, separate worker process. Runs jobs in-process when Redis is absent (development and tests). |
| **AI engine** | Gemini and OpenAI behind one interface, provider fallback chain, prompt-injection boundary, zod-validated structured output, prompt versioning, provider and latency recorded per review. |
| **Real-time** | Socket.io with JWT handshake auth, per-user and per-team rooms, Redis adapter (API) and Redis emitter (worker) for multi-instance fan-out, connection-state recovery. |
| **Caching** | Redis cache with O(1) namespace invalidation (per user, per team), in-memory fallback, `X-Cache` header. Redis-backed rate limits shared across instances. |
| **Teams** | Workspaces with owner/admin/member roles, a shared review board and review comments. Non-members get 404, so team existence is not leaked. |
| **GitHub** | Connect a repository with a token (encrypted at rest with AES-256-GCM); HMAC-SHA256 webhook verification on the raw body; delivery-id dedupe; PR files reviewed and the result posted back as a PR review. |
| **Editor** | CodeMirror 6 with syntax highlighting for every supported language. |
| **Operations** | Versioned, checksummed SQL migrations under an advisory lock; structured JSON logs (pino) with request ids and secret redaction; `/health/live` and `/health/ready` (database, Redis, queue); graceful shutdown; fail-fast env validation. |
| **Delivery** | Multi-stage non-root Docker images, docker-compose full stack, GitHub Actions (tests against real Postgres and Redis, coverage gate, production boot smoke test, dependency audit, image build and push to GHCR, Render deploy). |

## Quick start (Docker, full stack)

```bash
cp .env.example .env
# fill JWT_ACCESS_SECRET and ENCRYPTION_KEY with: openssl rand -hex 32
# add GEMINI_API_KEY and/or OPENAI_API_KEY (the stack runs in production mode, so a real provider is required)
docker compose up --build
```

- App: http://localhost:8080 · API: http://localhost:5000 · readiness: http://localhost:5000/health/ready
- More workers: `docker compose up --scale worker=3`
- If ports 5432 or 6379 are taken locally, set `POSTGRES_HOST_PORT` / `REDIS_HOST_PORT` in `.env`.

## Local development

Requires Node 22+ and PostgreSQL 14+. Redis 7 is optional in development.

```bash
cd server && cp .env.example .env   # fill in values
npm ci
npm run migrate                     # or set MIGRATE_ON_BOOT=true
npm run dev                         # API (+ in-process worker when RUN_WORKER_IN_PROCESS=true)
npm run dev:worker                  # optional: dedicated worker process

cd ../client && npm ci && npm run dev   # http://localhost:5173 (proxies /api and /socket.io)
```

Server configuration is documented in [server/.env.example](server/.env.example) and validated by [server/src/config/env.js](server/src/config/env.js). In production the server refuses to boot without `REDIS_URL`, `ENCRYPTION_KEY` and a 32+ character `JWT_ACCESS_SECRET`, or with the mock AI provider.

## Testing

```bash
cd server
npm test               # unit + integration tests against a real Postgres (TEST_DATABASE_URL)
npm run test:coverage  # enforces the line-coverage threshold
```

Integration suites cover auth (rotation, reuse detection, logout-all), password reset, the review pipeline (idempotency, access control, retries), teams, GitHub webhooks (signature, dedupe, PR review posting) and Socket.io isolation between users.

## API

All endpoints are under `/api` and return `{ success, data | message, code }`. Errors carry a stable `code` such as `VALIDATION_FAILED` or `TOKEN_EXPIRED`.

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/register`, `/auth/login` | Returns an access token and sets the `rt` refresh cookie |
| POST | `/auth/refresh` | Rotates the refresh token (trusted origin required) |
| POST | `/auth/logout`, `/auth/logout-all` | |
| POST | `/auth/forgot-password`, `/auth/reset-password` | Forgot always answers 202 |
| GET | `/auth/me` | |
| POST | `/reviews` | 202 + `Location`; supports `Idempotency-Key` |
| POST | `/reviews/upload-file` | multipart `codeFile` (up to 512 KB) |
| GET | `/reviews`, `/reviews/analytics`, `/reviews/:id` | Paginated and filterable |
| POST | `/reviews/:id/retry` | Failed reviews only |
| PUT | `/reviews/:id/team` | Share to, or unshare from, a team |
| GET / POST / DELETE | `/reviews/:id/comments[/:commentId]` | |
| DELETE | `/reviews/:id` | |
| GET / POST | `/teams` | |
| GET / DELETE | `/teams/:teamId` | |
| GET | `/teams/:teamId/reviews` | Shared review board |
| POST / PATCH / DELETE | `/teams/:teamId/members[/:userId]` | Role-checked |
| GET / POST / DELETE | `/integrations/github/repositories[/:id]` | |
| POST | `/integrations/github/webhook` | Called by GitHub; HMAC verified |
| GET / POST / DELETE | `/favorites`, `/favorites/toggle`, `/favorites/:reviewId` | |
| PUT / POST / DELETE | `/users/profile`, `/users/avatar`, `/users/change-password`, `/users/account` | |
| GET | `/reports/:id/pdf`, `/reports/:id/docx` | |
| GET / DELETE | `/admin/stats`, `/admin/users[/:userId]`, `/admin/reviews` | Admin role |

Real-time events (Socket.io, connect with `auth: { token }`): `review:updated` goes to the owner and `team:review_updated` to team members.

## GitHub integration setup

1. In **Integrations**, connect `owner/repo` with a fine-grained token that has *Pull requests: read & write* and *Contents: read*. The response shows the webhook URL and a generated secret once.
2. In the repository, open *Settings → Webhooks → Add webhook*. Use payload URL `https://<api-host>/api/integrations/github/webhook`, content type `application/json`, the secret from step 1, and the **Pull requests** event.
3. Opening or pushing to a PR enqueues a review. The result is posted on the PR and appears in your history.

## Deployment

- **Render**: [render.yaml](render.yaml) provisions the API and a Key Value (Redis) instance. Set `DATABASE_URL`, `ENCRYPTION_KEY`, `CLIENT_URL`, `APP_BASE_URL`, the AI keys, `SENDGRID_API_KEY` and `EMAIL_FROM` in the dashboard.
- **CI/CD**: [.github/workflows/ci.yml](.github/workflows/ci.yml). Add the repository secret `RENDER_DEPLOY_HOOK_URL` to deploy from `main`; images are pushed to GHCR.
- **Client**: Vercel (see [client/vercel.json](client/vercel.json)) or the nginx image in [client/Dockerfile](client/Dockerfile).

## Project layout

```
server/src
  config/        env validation, database pool
  db/            migration runner + versioned SQL
  lib/           logger, redis, crypto
  middleware/    auth, validation, security, cache, errors, uploads
  models/        SQL data access
  services/      auth, tokens, reviews, teams, github, email, cache, AI engine
  queues/        BullMQ producers (inline fallback)
  workers/       job processors + worker bootstrap
  realtime/      socket server + cross-process publisher
  routes/ controllers/ validation/
  server.js      API entrypoint      worker.js   worker entrypoint
client/src       React 19 + Vite SPA
```
