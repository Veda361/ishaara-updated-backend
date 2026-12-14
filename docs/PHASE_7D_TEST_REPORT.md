# ISHAARA — Phase 7D Test Report

**Phase:** 7D — Passenger Live End-to-End Backend Integration  
**Date:** 2026-12-12  
**Repositories Verified:** `packages/shared-types`, `packages/api-client`, `ishara-updated-backend`, `ishara-web-next`

---

## 1. Exact Test & Verification Results

### 1.1 `@ishaara/shared-types` (`packages/shared-types`)

- Command: `npm run typecheck && npm run build && npm test`
- Result: **PASSED** — TypeScript `tsc --noEmit` (0 errors), `tsc -p tsconfig.json` build clean, Vitest **1 / 1 file, 3 / 3 tests passed**.
- Coverage: Validates Phase 7D `bookingSummarySchema`, `paymentTransactionSchema` (including `PaymentStatus` `CREATED` and optional `checkout.publicKey`), `sosIncidentSchema`, `supportTicketDetailSchema`, and `notificationPushConfigSchema`.

### 1.2 `@ishaara/api-client` (`packages/api-client`)

- Command: `npm run typecheck && npm run build && npm test`
- Result: **PASSED** — TypeScript `tsc --noEmit` (0 errors), `tsc -p tsconfig.json` build clean, Vitest **1 / 1 file, 6 / 6 tests passed**.
- Coverage: Enforces `credentials: 'include'`, `X-Request-Id`, normalized error handling, `AbortSignal`, idempotency keys, Phase 7C endpoints, and Phase 7D `journeys.search`, `conversations.create`, and `notifications.registerDeviceToken`.

### 1.3 `ishara-updated-backend`

- Commands:
  - `npm run format:check`: **PASSED** (`All matched files use Prettier code style!`)
  - `npm run typecheck`: **PASSED** (`0` errors)
  - `npm run lint`: **PASSED** (`0` errors)
  - `npm run build`: **PASSED** (`tsc -p tsconfig.build.json`)
  - `npm test` (default mocked/in-memory unit + integration + security run):
    - **23 test files passed, 5 skipped (of 28 total)**
    - **106 tests passed, 9 skipped (of 115 total)**
    - Includes new `src/tests/integration/phase7d-passenger-checkout.test.ts` (**3 / 3 passed**):
      1. Verifies non-secret `checkout: { providerName: 'razorpay', publicKey }` returned on order creation without leaking `PAYMENT_SECRET_KEY` or `PAYMENT_WEBHOOK_SECRET`.
      2. Enforces `403 PAYMENT_ACCESS_DENIED` when another user attempts `POST /api/v1/payments/orders`.
      3. Cryptographically verifies valid Razorpay HMAC-SHA256 signatures and rejects tampered signatures.
- **Explicitly Gated / Unverified Against Live Remote DB (`RUN_POSTGIS_TESTS=true`):**
  - Default `npm test` skips the 5 database-dependent integration files (`postgres-phase4-concurrency.test.ts`, `postgres-phase5-realtime.test.ts`, `postgres-phase6-operations.test.ts`, `postgres-phase7c-identity.test.ts`, `postgis-geospatial.test.ts`).
  - Targeted execution with `.env` (`NODE_OPTIONS="-r dotenv/config" RUN_POSTGIS_TESTS=true npx vitest run src/tests/integration/postgres-phase4-concurrency.test.ts src/tests/integration/postgres-phase5-realtime.test.ts`) failed in `beforeAll` with `pg-pool` `Connection terminated due to connection timeout` when connecting to the configured remote PostgreSQL database (no local PostgreSQL test instance was running). Therefore, real PostgreSQL seat-locking concurrency (`postgres-phase4-concurrency.test.ts`) and live PostgreSQL+Redis Socket.IO tests (`postgres-phase5-realtime.test.ts`) were **not executed successfully in this environment** and must be run against an active PostgreSQL/PostGIS database in CI/staging.

### 1.4 `ishara-web-next`

- Commands:
  - `npm run typecheck`: **PASSED** (`0` errors)
  - `npm run lint`: **PASSED** (`0` errors, `0` warnings)
  - `npm test`: **PASSED** — **6 test files passed, 31 / 31 tests passed** (includes new `passengerPhase7d.test.ts` & `passengerChatAndRealtime.test.ts`)
  - `npm run build`: **PASSED** — Next.js `15.5.29` compiled and generated all 43 routes cleanly (`43/43` static/dynamic traces).

---

## 2. Live External Sandbox Gating Status

| External Service                 | Verification Scope Completed                                                                                         | Manual / Sandbox Verification Still Needed                                                        |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------ |
| **PostgreSQL / PostGIS + Redis** | HTTP integration & mocked Prisma/service tests pass (`106/106`)                                                      | Re-run `RUN_POSTGIS_TESTS=true npm test` against reachable local/staging PostgreSQL+PostGIS+Redis |
| **Razorpay Checkout**            | Order public key alignment & HMAC SHA-256 verification tested (`3/3`)                                                | End-to-end interactive Razorpay test card/UPI modal & signed webhook test in staging browser      |
| **Firebase Web Push (`FCM`)**    | Public SDK config endpoint + service worker (`firebase-messaging-sw.js`) + device token registration contract tested | Live browser `Notification.requestPermission()` + FCM message push delivery verification          |
| **Maps / Routing**               | `MAPS_PROVIDER=mock-dev` configured cleanly for local dev                                                            | Configure live Google Maps / Mapbox key before staging/production discovery                       |
