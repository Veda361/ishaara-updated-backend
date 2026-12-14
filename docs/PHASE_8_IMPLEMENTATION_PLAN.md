        # ISHAARA — Phase 8 Master Implementation Plan

**Workspace:** `/home/dev/updated-ishaara`  
**Document Status:** Execution Plan (Phase 8A First — Audit Before Implementation)  
**Authoritative Target:** Production Hardening, Security, Reliability, Scalability & Deployment Readiness (`8A` → `8K`)

---

## 1. Purpose & Execution Rule

This document defines the sequential execution plan for **ISHAARA Phase 8** across all six workspace components:

1. `ishara-updated-backend` — Express 5 + TypeScript + Prisma 7 + PostgreSQL/PostGIS + Better Auth + Redis/BullMQ + Socket.IO modular monolith (port `3001`)
2. `ishara-web-next` — Passenger & Driver Next.js 15 / React 19 application (port `3000`)
3. `agency-dashboard` — Agency Owner Next.js application (port `3003`)
4. `platform-admin` — Platform Admin Next.js application (port `3004`)
5. `packages/shared-types` — Shared Zod contracts and TypeScript DTOs (`@ishaara/shared-types`)
6. `packages/api-client` — Shared HTTP and Socket.IO client (`@ishaara/api-client`)

### Mandatory Sequencing Rule

- **Execute Phase 8A (`docs/PHASE_8A_PRODUCTION_READINESS_AUDIT.md`) first.**
- **Wait for explicit user approval after reporting Phase 8A findings before writing any Phase 8B implementation changes.**
- Work sequentially (`8A → 8B → 8C → 8D → 8E → 8F → 8G → 8H → 8I → 8J → 8K`), keeping changes modular, tested, and security-first.
- Mark any uncredentialed external sandbox integration as `BLOCKED_EXTERNAL_DEPENDENCY` rather than claiming live verification.

---

## 2. Verified Current Workspace Baseline (Pre-8A Snapshot)

Direct repository and file verification reveals key updates compared to the earlier [PHASE_8_PRE_IMPLEMENTATION_AUDIT.md](file:///home/dev/updated-ishaara/ishara-updated-backend/docs/PHASE_8_PRE_IMPLEMENTATION_AUDIT.md):

| Component / Workstream                          | Current Observed State                                                                                                                                                                                                                                                             | Notes / Dependency Impact on Phase 8                                                                                                          |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend Phases 1–6 & 7B/7C                      | Implemented & test-stabilized (`29/29` Vitest files, `119/119` tests on isolated `ishaara_test` Docker PostGIS DB + Redis DB `1`)                                                                                                                                                  | Real external providers remain `mock-dev` / `disabled` in tests (`BLOCKED_EXTERNAL_DEPENDENCY` until 8D sandboxes).                           |
| `packages/shared-types` & `packages/api-client` | Extended for Phase 7D Passenger workflows (`journeys`, `bookings`, `payments`, `tracking`, `conversations`, `sos`, `ratings`, `support`, `notifications`)                                                                                                                          | Needs audit for Driver ops (`7E`), Agency (`7F`), and Admin (`7G`) coverage and CI package build parity.                                      |
| `ishara-web-next` — Passenger (Phase 7D)        | Implemented per [PHASE_7D_IMPLEMENTATION_REPORT.md](file:///home/dev/updated-ishaara/ishara-updated-backend/docs/PHASE_7D_IMPLEMENTATION_REPORT.md) (`passengerService.ts` uses `webApiClient` + `createIdempotencyKey`, `firebase@^13.5.0` added; `mockPassengerData.ts` deleted) | Earlier pre-implementation audit flagged 7D as `NOT_IMPLEMENTED`; Phase 8A will re-verify all Passenger screens and env vars on current code. |
| `ishara-web-next` — Driver Ops (Phase 7E)       | Still relies on `MOCK_EARNINGS_DATASETS`, `MOCK_EARNINGS_CHART_SERIES`, and `tripMockService` (`isMockService: true`) in `src/features/driver-ops` and `src/features/trips`                                                                                                        | Blocks end-to-end staging acceptance (`8K`) unless Phase 7E is completed before `8K`.                                                         |
| `agency-dashboard` (Phase 7F)                   | Minimal 7-file shell (`page.tsx`, `layout.tsx`, `AgencyAuthGate.tsx`, `agency-guard.ts`, `client.ts`, `__tests__/agency-guard.test.ts`, `globals.css`)                                                                                                                             | Missing multi-page CRUD/ops screens; blocks full staging workflow in `8K`.                                                                    |
| `platform-admin` (Phase 7G)                     | Minimal 7-file shell (`page.tsx`, `layout.tsx`, `PlatformAdminAuthGate.tsx`, `platform-guard.ts`, `client.ts`, `__tests__/platform-guard.test.ts`, `globals.css`)                                                                                                                  | Missing operator console views; blocks admin acceptance workflow in `8K`.                                                                     |
| Containerization & CI/CD                        | Backend has `Dockerfile` (Node 24 multi-stage, non-root `node`, `cmd ["node", "dist/index.js"]`), `docker/docker-compose.yml`, `docker/docker-compose.test.yml`. Frontend apps have **no Dockerfiles**. Zero `.github/workflows` exist.                                            | Phase `8I` and `8J` scope.                                                                                                                    |
| Database Config Audit Item                      | `src/config/database.ts` creates `pg.Pool` (`max: 20`, `idleTimeoutMillis: 30_000`, `connectionTimeoutMillis: 5_000`) without explicit query/statement timeout options                                                                                                             | Phase `8A` finding & `8C` remediation target.                                                                                                 |
| Secret Hygiene Item                             | Local Firebase Admin service-account JSON exists in backend directory (untracked/gitignored); `.env` / Firebase web config values appeared in development context                                                                                                                  | Phase `8A`/`8B` rotation & secret-management remediation target.                                                                              |

---

## 3. Immediate Execution Plan — Phase 8A (Complete Architecture & Production Readiness Audit)

**Objective:** Inspect all six workspace components end-to-end against actual code, configuration, tests, Dockerfiles, and provider setup; classify every gap; produce `docs/PHASE_8A_PRODUCTION_READINESS_AUDIT.md`; stop for user approval.

### Step 8A.1 — Repository, Build & Baseline Test Health Verification

- Inspect git status, branch/remote hygiene, and tracked vs. ignored sensitive files across `ishara-updated-backend` and `ishara-web-next` (plus inspect `agency-dashboard`, `platform-admin`, `packages/shared-types`, `packages/api-client`).
- Run baseline checks (`typecheck`, `lint`, `test`, `build`) across all six workspace packages/apps without altering application code and record actual exit codes and counts.

### Step 8A.2 — Configuration, Secrets & Environment Audit

- Audit `ishara-updated-backend/src/config/env.ts` production guards (`NODE_ENV=production` restrictions for `console-dev`, `mock-dev`, `BETTER_AUTH_SECRET`, cookie flags, `TRUSTED_ORIGINS`, `CORS_ALLOWED_ORIGINS`, TLS/HTTPS enforcement).
- Audit `.env.example`, `.env.test.example`, and frontend `.env.example` / `next.config.*` files for `NEXT_PUBLIC_*` secret exposure, hardcoded localhost fallbacks, and service-account JSON handling.

### Step 8A.3 — Database, PostGIS & Ledger Architecture Audit

- Inspect `prisma/schema.prisma`, all 6 migrations, `prisma.config.ts`, and `src/config/database.ts` (pool sizes, idle/connection timeouts, statement/transaction timeout gaps, Neon pooled vs. unpooled usage).
- Inspect `bookings`, `seat_reservations`, `payments`, `refunds`, `ledger`, `settlements`, and PostgreSQL immutability triggers (`postgres-phase4-concurrency.test.ts`, `postgres-phase6-operations.test.ts`).

### Step 8A.4 — Security, Auth, Tenancy, Realtime & Storage Audit

- Inspect Better Auth setup (`src/auth/better-auth.ts`, `src/config/auth.ts`, `src/auth/session.service.ts`), session cookie flags (`Secure`, `HttpOnly`, `SameSite`, domain scoping), OTP rate limiting, and OAuth callback/origin validation.
- Inspect `src/middleware/{authentication,authorization,agency-context,platform-permission,platform-reviewer,rate-limit,error-handler}.ts` across all routes for RBAC, IDOR, body size limits, Zod strictness, SSRF, and safe error serialization.
- Inspect `src/realtime/{socket-auth,socket-authorization,socket-server}.ts` and `src/providers/storage/*` for room authorization, file MIME/size validation, and presigned URL controls.

### Step 8A.5 — External Providers, Workers, Containers, CI/CD & Observability Audit

- Inspect `src/providers/{payments,sms,email,maps,notifications,document-verification}/*`, `src/jobs/*`, `src/config/{redis,logger}.ts`, health/readiness endpoints (`src/app.ts`), `Dockerfile`, `docker/*`, and missing `.github/workflows/*` and frontend Dockerfiles.
- Inspect remaining mock workflows (`7E`, `7F`, `7G`, `7H`) and reconcile `PHASE_8_PRE_IMPLEMENTATION_AUDIT.md` status classifications cleanly.

### Step 8A.6 — Deliverable & Approval Gate

- Write `docs/PHASE_8A_PRODUCTION_READINESS_AUDIT.md` classifying every finding under `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, and `INFORMATIONAL` with concrete evidence, affected file paths, remediation owners, and Stage (`8B`–`8K` or `7E`–`7H`) assignments.
- **Stop after delivering `docs/PHASE_8A_PRODUCTION_READINESS_AUDIT.md` and present findings for user approval before Phase 8B.**

---

## 4. Roadmap for Subsequent Sequential Stages (Phases 8B – 8K)

Each stage follows the 10-step discipline (Audit → Plan → Dependencies → Minimal Safe Edits → Tests → Security Review → Results Report → Approval Gate).

### Phase 8B — Security Hardening (`docs/PHASE_8B_SECURITY_AUDIT.md`)

- **Scope:** Better Auth cookie hardening (`Secure`, `HttpOnly`, `SameSite`, HTTPS checks), OAuth redirect & trusted origin allowlists, CSRF & session fixation checks, full route-by-route RBAC/IDOR audit, tightened Zod validation & body limits, rate limiting for auth/OTP/payment/SOS endpoints, error sanitization verification, Git/bundle secret scanning, and credential rotation procedures.
- **Acceptance:** Regression tests for every critical/high security finding; zero `NEXT_PUBLIC_*` private secrets; all Supertest security suites green.

### Phase 8C — Database Reliability & Data Integrity (`docs/PHASE_8C_DATABASE_RELIABILITY.md`)

- **Scope:** Add configurable `statement_timeout` / transaction timeout guards and pool tuning in `src/config/database.ts`; audit PostgreSQL/PostGIS spatial & composite indexes, FK constraints, unique constraints, reservation TTL cleanup, idempotency keys, immutable ledger triggers, and financial reconciliation recovery behavior; establish backup/restore scripts.
- **Acceptance:** Concurrent overbooking tests, payment/webhook idempotency tests, immutable ledger checks, and clean migration application pass against fresh isolated PostgreSQL/PostGIS.

### Phase 8D — External Provider Sandbox Verification (`docs/PHASE_8D_PROVIDER_SANDBOX_REPORT.md`)

- **Scope:** Real sandbox verification matrix (only where valid sandbox credentials are provided): Razorpay order/verify/webhook/refund, Supabase S3 presigned PUT/GET & MIME controls, Twilio/MSG91 SMS OTP, Resend email, FCM Web/Android push, Google Maps/Mapbox routing, Google OAuth flow, APNs (if Apple credentials exist).
- **Acceptance:** Every verified provider records actual request/response evidence; any missing credential set is explicitly marked `BLOCKED_EXTERNAL_DEPENDENCY`.

### Phase 8E — Backend Performance & Scalability (`docs/PHASE_8E_PERFORMANCE_REPORT.md`)

- **Scope:** Evidence-based optimization of PostGIS discovery queries, Prisma N+1 hotspots, Redis caching with safe tenant-scoped keys & invalidation, BullMQ concurrency/backoff/DLQ tuning, request timeouts, and graceful shutdown for both API (`dist/index.js`) and Worker (`dist/worker.js`).
- **Acceptance:** Documented before/after latency & query plans (`EXPLAIN ANALYZE` on discovery/hot paths); zero cross-tenant cache leakage.

### Phase 8F — Load, Stress & Failure Testing (`docs/PHASE_8F_LOAD_TEST_REPORT.md`)

- **Scope:** Add reproducible `k6` (or equivalent) load scenarios covering search, booking contention, payment orders, webhooks, GPS ingestion, Socket.IO concurrency, queue spikes, agency/admin dashboards, plus chaos tests (Redis down, DB transient failure, provider timeout, worker crash, duplicate webhooks).
- **Acceptance:** Measured `p50`/`p95`/`p99`, RPS, error rates, pool usage, Redis memory, and queue depth recorded without fabricated metrics.

### Phase 8G — Observability & Incident Management (`docs/PHASE_8G_OBSERVABILITY_RUNBOOK.md`, `docs/PHASE_8G_INCIDENT_RESPONSE.md`)

- **Scope:** Validate Pino redaction (secrets/OTP/tokens/KYC docs), request/correlation/tenant/job IDs, readiness/metrics endpoints (`/health`, `/health/ready`, queue backlog, Socket.IO & worker heartbeats), and actionable alert definitions (HTTP 5xx, pool exhaustion, webhook/payment failures, SOS failures, Redis/worker down).

### Phase 8H — Backup, Disaster Recovery & Data Retention (`docs/PHASE_8H_BACKUP_RESTORE_DRILL.md`)

- **Scope:** Automated backup policy, Neon PITR + logical `pg_dump` procedures, RTO/RPO targets, Redis & BullMQ recovery strategy, object storage recovery, audit/security retention sweeps, user deletion workflows, and ledger retention compliance. Execute a real restore drill against `ishaara_test` / an isolated container.

### Phase 8I — Production Containerization (`docs/PHASE_8I_CONTAINERIZATION_REPORT.md`)

- **Scope:** Multi-stage Node 24 non-root Dockerfiles for Backend Worker (`dist/worker.js`) + `ishara-web-next` (`3000`), `agency-dashboard` (`3003`), and `platform-admin` (`3004`); harden `ishara-updated-backend/Dockerfile`; add production Compose / deployment manifest with healthchecks, graceful shutdown, runtime-only deps, and consistent cross-app production origins.

### Phase 8J — CI/CD & Release Automation (`.github/workflows/ci.yml`, `.github/workflows/release.yml`, `docs/PHASE_8J_CICD_REPORT.md`)

- **Scope:** PR quality gates across all apps (format, typecheck, lint, unit tests, PostgreSQL/PostGIS integration tests, builds), main-branch container build + vulnerability scan + manual deployment approval gate, and release image tagging + safe migration & rollback automation.

### Phase 8K — Staging Deployment & Production Release Gate (`docs/PHASE_8K_STAGING_ACCEPTANCE_REPORT.md`)

- **Prerequisite:** Requires completion of remaining Phase `7E` (Driver), `7F` (Agency Dashboard), `7G` (Platform Admin), and `7H` (Playwright E2E) plus `8B`–`8J`.
- **Scope:** Full HTTPS staging verification of Passenger, Driver, Agency, and Platform Admin end-to-end journeys with zero mock providers/data, verified ledger balance, cross-tenant isolation, and formal Go/No-Go release checklist.

---

## 5. Immediate Next Action

Upon user confirmation, execute **Phase 8A only**: run the full cross-workspace audit across all six components and deliver `docs/PHASE_8A_PRODUCTION_READINESS_AUDIT.md` before making any Phase 8B code changes.
