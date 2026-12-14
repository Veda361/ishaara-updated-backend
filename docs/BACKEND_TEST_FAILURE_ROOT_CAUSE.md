# ISHAARA Backend — Test Failure Root Cause Analysis

## 1. Failure Summary Before Stabilization

Running `RUN_POSTGIS_TESTS=true npm test` previously produced:

- **PostgreSQL/PostGIS integration failures/skips:** Prisma failed to connect with `Authentication failed against the database server, the provided database credentials for ishaara are not valid`.
- **HTTP `500` errors in 7 mocked integration/security test suites:** Endpoints expected to return `200`, `201`, or `403` returned `500 INTERNAL_SERVER_ERROR` whenever `RUN_POSTGIS_TESTS=true`.

---

## 2. Root Cause 1 — Missing Isolated PostGIS Test Database & Weak Env Override

- **Observed behavior:** `src/tests/setup.ts` pointed `DATABASE_URL` to `postgresql://ishaara:test_password@localhost:5432/ishaara_test`, and used `??=` when `RUN_POSTGIS_TESTS === 'true'`.
- **Cause:**
  1. Host PostgreSQL 16 listening on `localhost:5432` did not have role `ishaara`, database `ishaara_test`, or the `postgis` extension (`postgresql-16-postgis-3` not installed).
  2. Using `??=` allowed an outer shell `DATABASE_URL` to leak into Vitest runs instead of deterministically isolating tests to `ishaara_test`.
- **Fix:**
  - Provisioned `docker/docker-compose.test.yml` running `postgis/postgis:17-3.5` on `127.0.0.1:5433` with database `ishaara_test` and test-only credentials, plus `.env.test.example` and `.env.test.local`.
  - Updated `src/tests/setup.ts` to read `.env.test.local` only (never `.env`), unconditionally override `DATABASE_URL` and `DATABASE_URL_UNPOOLED`, and enforce `assertSafeTestDatabaseUrl` (`localhost`/`127.0.0.1`/`::1`/`postgres-test` + `*_test` database name).

---

## 3. Root Cause 2 — Mocked HTTP Tests Triggering Live PostgreSQL RBAC Lookups Under `RUN_POSTGIS_TESTS=true`

- **Affected test files:**
  1. `src/tests/integration/phase2-workflows.test.ts` (`PATCH /api/v1/users/me` -> `500` instead of `200`)
  2. `src/tests/integration/phase5-workflows.test.ts` (`POST /api/v1/sos` -> `500` instead of `201`)
  3. `src/tests/integration/phase7b-backend-gaps.test.ts` (`GET /api/v1/users/me` -> `500` instead of `200`)
  4. `src/tests/integration/phase7c-identity-onboarding.test.ts` (`GET /api/v1/users/me` -> `500` instead of `200`)
  5. `src/tests/security/phase2-security.test.ts` (`POST /api/v1/verification/cases/:caseId/approve` -> `500` instead of `403`)
  6. `src/tests/security/phase5-security.test.ts` (`POST /api/v1/sos/:incidentId/resolve` -> `500` instead of `403`)
  7. `src/tests/security/phase6-security.test.ts` (`GET /api/v1/admin/overview` for ordinary passenger -> `500` instead of `403`)

- **Exact code path & exception chain:**
  1. Requests hit `users.service.ts` (`getMyProfile` / `updateMyProfile`), `sos.controller.ts` (`requireActor`), `support.controller.ts` (`requireActor`), `middleware/platform-reviewer.ts` (`requirePlatformReviewer`), or `middleware/platform-permission.ts` (`requirePlatformPermission`).
  2. All five call sites forward `req.auth.user.platformRoles` to `resolvePlatformAuthForUser(...)` only when `req.auth.user.platformRoles` is defined (`...(req.auth.user.platformRoles ? { preloadedRoles: req.auth.user.platformRoles } : {})`).
  3. In `src/middleware/platform-permission.ts`:
     ```ts
     if (
       params.preloadedRoles ||
       params.preloadedPermissions ||
       (process.env['NODE_ENV'] === 'test' && process.env['RUN_POSTGIS_TESTS'] !== 'true')
     )
     ```
     When `RUN_POSTGIS_TESTS=true` and `preloadedRoles` was `undefined`, `resolvePlatformAuthForUser` fell through to:
     ```ts
     const assignments = await prisma.adminRoleAssignment.findMany({ ... });
     ```
  4. Those seven test files built in-memory mock Express apps whose mock session resolvers omitted `platformRoles` on ordinary/unprivileged test users (while privileged mock users in `phase7b-backend-gaps.test.ts` and `phase6-security.test.ts` already set `platformRoles: [...]`).
  5. Consequently, under `RUN_POSTGIS_TESTS=true`, every unprivileged mock actor query hit `prisma.adminRoleAssignment.findMany()`, which failed with Prisma authentication failure against `localhost:5432/ishaara_test`, throwing an unhandled non-`AppError` exception that `src/middleware/error-handler.ts` mapped to HTTP `500`. Even with a live database, leaving `platformRoles` undefined improperly coupled in-memory mocked HTTP tests to live PostgreSQL state.

- **Classification:** Test session-mock omission (`platformRoles` omitted on unprivileged mock users), exposed whenever `RUN_POSTGIS_TESTS=true` disabled the non-PostGIS test shortcut in `resolvePlatformAuthForUser`. **Production code (`src/middleware/platform-permission.ts`) was kept intact** so real sessions without `platformRoles` always query authoritative PostgreSQL `AdminRoleAssignment` records in production and in real-DB integration tests.

- **Fix implemented:**
  - Added `platformRoles: []` explicitly to the unprivileged mock session builders across all 7 mocked HTTP test files:
    - `src/tests/integration/phase2-workflows.test.ts`
    - `src/tests/integration/phase5-workflows.test.ts`
    - `src/tests/integration/phase7b-backend-gaps.test.ts`
    - `src/tests/integration/phase7c-identity-onboarding.test.ts`
    - `src/tests/security/phase2-security.test.ts`
    - `src/tests/security/phase5-security.test.ts`
    - `src/tests/security/phase6-security.test.ts`
  - Added `src/tests/unit/test-setup-guard.test.ts` verifying:
    - All 7 fixed mocked HTTP suites + unit regression tests pass under `RUN_POSTGIS_TESTS=true` even when `TEST_DATABASE_URL` points to an unreachable local `_test` endpoint (`postgresql://bad:bad@127.0.0.1:59999/fake_test`), proving zero unintended PostgreSQL dependency in mocked HTTP tests.
    - `resolvePlatformAuthForUser` skips DB when `preloadedRoles: []` is supplied and still queries `prisma.adminRoleAssignment.findMany` when `preloadedRoles` is omitted under `RUN_POSTGIS_TESTS=true`.
    - `assertSafeTestDatabaseUrl` rejects remote/Neon and non-`_test` URLs.
