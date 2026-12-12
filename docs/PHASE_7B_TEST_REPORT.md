# ISHAARA — Phase 7B Test & Verification Report

**Date:** 2026-12-12  
**Verification Scope:** All packages, existing Passenger+Driver web frontend, new Agency Owner & Platform Admin shells, and unified backend (`BG-1`–`BG-5` + regression suite).

---

## 1. Summary Matrix (Observed After Final Edits)

| Repository / Package     | Format                            | Typecheck                   | Lint                              | Unit / Integration Tests                                            | Build                                     |
| :----------------------- | :-------------------------------- | :-------------------------- | :-------------------------------- | :------------------------------------------------------------------ | :---------------------------------------- |
| `packages/shared-types`  | N/A                               | Covered by `build`          | N/A                               | **1/1 passed** (`vitest run`)                                       | **Passed** (`tsc -p tsconfig.json`)       |
| `packages/api-client`    | N/A                               | Covered by `build`          | N/A                               | **4/4 passed** (`vitest run`)                                       | **Passed** (`tsc -p tsconfig.json`)       |
| `ishara-updated-backend` | **Passed** (`prettier --check .`) | **Passed** (`tsc --noEmit`) | **Passed** (`eslint .`)           | **21/25 files passed, 4 skipped** (`101 passed \| 8 skipped` tests) | **Passed** (`tsc -p tsconfig.build.json`) |
| `ishara-web-next`        | N/A                               | **Passed** (`tsc --noEmit`) | **Passed** (0 errors, 0 warnings) | **3/3 passed** (`vitest run`)                                       | **Passed** (`next build`, 50 routes)      |
| `agency-dashboard`       | N/A                               | **Passed** (`tsc --noEmit`) | **Passed** (0 errors, 0 warnings) | **2/2 passed** (`vitest run`)                                       | **Passed** (`next build`, 4 routes)       |
| `platform-admin`         | N/A                               | **Passed** (`tsc --noEmit`) | **Passed** (0 errors, 0 warnings) | **2/2 passed** (`vitest run`)                                       | **Passed** (`next build`, 4 routes)       |

---

## 2. Detailed Test Breakdown

### 2.1 Backend (`ishara-updated-backend`)

- Command: `npm run format:check && npm run typecheck && npm run lint && npm run test && npm run build`
- **Phase 7B Test Files Added / Updated:**
  - `src/tests/unit/env.test.ts` (5 tests) — verified `MAPS_PROVIDER=mock-dev` passes in development/test and throws in `production`.
  - `src/tests/integration/phase7b-backend-gaps.test.ts` (8 tests):
    1. CORS allowlist (`3000`, `3002`, `3003`, `3004`) with `Access-Control-Allow-Credentials: true` and `403 CORS_DENIED` on untrusted origin.
    2. `BG-1`: `GET /api/v1/users/me` returns server-derived `isPlatformReviewer`, `platformRoles`, and `platformPermissions` (`401` unauthenticated; client `x-platform-role` ignored).
    3. `BG-2`: `GET /api/v1/vehicles` scoped to agency owner/manager, agency driver (assigned only), and individual driver (`403` for cross-tenant or non-driver).
    4. `BG-3`: `GET /api/v1/journeys/agencies/:agencyId` enforces `AGENCY_OWNER` / `AGENCY_MANAGER` (`403` for `AGENCY_DRIVER` and outsiders).
    5. `BG-4`: `GET /api/v1/payments/me` enforces authentication (`401`) and strict `passengerUserId` filtering + pagination.
    6. `BG-5`: `GET /api/v1/agencies/:agencyId/drivers` returns tenant-isolated agency driver roster with `driverProfileId` (`403` for outsiders).
    7. `DevMockMapsProvider`: computes routes in development and throws synchronously in `production`.
    8. OpenAPI 3.1 contract checks verifying `/users/me`, `/vehicles`, `/journeys/agencies/{agencyId}`, `/payments/me`, and `/agencies/{agencyId}/drivers`.
- **Skipped Tests (`4` files / `8` tests):** `postgis-geospatial.test.ts`, `postgres-phase4-concurrency.test.ts`, `postgres-phase5-realtime.test.ts`, and `postgres-phase6-operations.test.ts` remain gated behind `RUN_POSTGIS_TESTS=true` (require active PostgreSQL+PostGIS and Redis containers).

### 2.2 Shared Packages

- `packages/shared-types/src/__tests__/shared-types.test.ts`: `1/1 passed` (envelope schema validation, `hasAnyPlatformPermission`, `REALTIME_EVENTS`, `ROOM_BUILDERS`).
- `packages/api-client/src/__tests__/api-client.test.ts`: `4/4 passed` (`credentials: 'include'`, `X-Request-Id`, `X-Agency-Id`, error normalization + `onUnauthorized`, `AbortSignal` cancellation, `createIdempotencyKey`, and `vehicles.list`).

### 2.3 Frontends

- `ishara-web-next/src/features/auth/services/__tests__/authService.test.ts`: `3/3 passed` (`APP_CONFIG.authMode === 'better-auth'`, passwordless email bypass blocked, `submitProfileSetup` never sends `globalRole` + normalizes `+91` phone digits correctly).
- `agency-dashboard/src/lib/__tests__/agency-guard.test.ts`: `2/2 passed` (`evaluateAgencyPortalAccess` denies unauthenticated/driver-only users and filters out `REVOKED` memberships).
- `platform-admin/src/lib/__tests__/platform-guard.test.ts`: `2/2 passed` (`evaluatePlatformAdminAccess` denies users without server-derived permissions and enforces specific `PlatformPermission` checks).
