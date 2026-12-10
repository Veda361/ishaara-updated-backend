# ISHAARA Backend — Phase 4 Production Readiness Audit

**Audit Scope:** Full review of Phases 1–4 across architecture, database migrations, concurrency, authentication, authorization, payments, double-entry ledger, BullMQ workers, Socket.IO realtime security, frontend API contracts, and runtime environment configuration.  
**Audit Date:** 2026-12-10

---

## Executive Readiness Summary

- **Core Transactional Engine (Phases 1–4):** **READY FOR STAGING** — PostgreSQL ACID seat locking (`FOR UPDATE`), concurrent booking saturation protection, PostGIS route discovery, double-entry ledger balance guarantees, webhook raw-body HMAC verification, agency tenant isolation, IDOR protections, and Socket.IO room authorization passed all automated unit, HTTP workflow, security, and real PostgreSQL concurrency/PostGIS tests (`16 / 16` files, `67 / 67` tests).
- **External Integrations & Live Production Launch:** **CONDITIONAL NO-GO FOR LIVE PRODUCTION TRAFFIC** until missing external provider transports (`SMS_PROVIDER`, `EMAIL_PROVIDER` transport adapters, live `PAYMENT_PROVIDER=razorpay` sandbox verification, `MAPS_PROVIDER`, `DOCUMENT_VERIFICATION_PROVIDER`) and `.env` startup credential pairs (`GOOGLE_CLIENT_SECRET`, `PAYMENT_*`) are configured and sandbox-tested.
- **No external integration is claimed verified against live third-party sandboxes in this report.** All payment, maps, SMS, email, and storage checks run against local development/mock adapters or offline harnesses.

---

## 1. Incomplete Integrations & Environment Audit (Phases 1–4)

Inspection of `src/config/providers.ts`, `src/providers/`, and active workspace environment flags (verified without exposing secret values):

| Integration                             | Phase | Implementation Status                                                                            | Workspace `.env` Status                                  | Production Readiness Gap                                                                                                               |
| --------------------------------------- | ----- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **PostgreSQL + PostGIS (Neon)**         | 1–4   | Fully wired via `PrismaPg` (`pg.Pool`) + raw PostGIS SQL + 4 additive migrations                 | `DATABASE_URL` & `DATABASE_URL_UNPOOLED` set             | Run `prisma migrate deploy` against Neon using unpooled URL; run `RUN_POSTGIS_TESTS=true` check against staging Neon branch            |
| **Redis / BullMQ / Socket.IO Adapter**  | 1–4   | `ioredis` primary + BullMQ queue/worker registries + Socket.IO Redis pub/sub adapter             | `REDIS_URL` set                                          | Verify TLS (`rediss://`) & managed Redis eviction policy (`noeviction`) in staging/prod                                                |
| **Google OAuth (Better Auth)**          | 2     | Wired conditionally in `src/auth/better-auth.ts`                                                 | **`GOOGLE_CLIENT_ID` set; `GOOGLE_CLIENT_SECRET` UNSET** | **`parseEnv` fails fast on startup** when `.env` is loaded unless `GOOGLE_CLIENT_SECRET` is set or `GOOGLE_CLIENT_ID` is cleared       |
| **OTP / SMS Delivery**                  | 1–2   | `DisabledSmsProvider` and dev-only `ConsoleDevSmsProvider` (`src/providers/sms/sms.provider.ts`) | `SMS_PROVIDER=console-dev`, `SMS_API_KEY` UNSET          | `console-dev` is blocked in `production`; `twilio` / `msg91` HTTP adapters throw placeholder errors until implemented & sandbox-tested |
| **Transactional Email**                 | 2, 4  | Interface + `DisabledEmailProvider` (`src/config/providers.ts`)                                  | **`EMAIL_PROVIDER=resend` & `EMAIL_API_KEY` set**        | **`createEmailProvider()` throws at runtime** for `resend`/`smtp`/`ses` until a live transport adapter is implemented                  |
| **Supabase S3 Private Storage**         | 2     | `S3CompatibleStorageProvider` (`src/providers/storage/s3-storage.provider.ts`)                   | `STORAGE_PROVIDER=supabase`, bucket/endpoint/keys set    | Implemented cleanly; requires live presigned upload/download smoke verification against target private bucket                          |
| **Maps & Road Routing**                 | 3     | `DisabledMapsProvider`, `DevMockMapsProvider`, `GoogleMapsProvider`, `MapboxMapsProvider`        | `MAPS_PROVIDER=disabled`, `MAPS_API_KEY` UNSET           | Google/Mapbox adapters implemented in code, not yet tested against live API keys                                                       |
| **Payment Gateway (Razorpay / Stripe)** | 4     | `DisabledPaymentProvider`, `MockPaymentProvider` (non-prod only), `RazorpayPaymentProvider`      | `PAYMENT_PROVIDER=disabled`, all `PAYMENT_*` keys UNSET  | Razorpay adapter not yet executed against live Razorpay Test Mode keys; `stripe` adapter intentionally unimplemented                   |
| **Document Verification (DigiLocker)**  | 2     | `DisabledDocumentVerificationProvider` only (`src/config/providers.ts`)                          | `DOCUMENT_VERIFICATION_PROVIDER=disabled`                | Manual reviewer workflow is complete; automated KYC adapter not yet implemented                                                        |

---

## 2. Prioritized Findings & Remediation Register

### Critical Issues

#### `C-1` — Parent `JourneyOffer` cancellation orphaned active `Booking` & `SeatReservation` rows and paid bookings

- **Location:** `src/modules/journey-offers/journey-offers.service.ts` (`cancelJourney`), `src/modules/journey-offers/journey-offers.repository.ts`
- **Status:** **FIXED & VERIFIED**
- **Impact (Pre-Fix):** Cancelling a published journey via `POST /api/v1/journeys/:journeyId/cancel` left `PENDING`, `ACCEPTED`, and `CONFIRMED` bookings open. Passengers on `ACCEPTED` bookings could still pay on a cancelled journey, and `CONFIRMED` paid passengers received neither seat-hold release nor automatic refund initiation.
- **Remediation Applied:**
  - Locked `journey_offers` row `FOR UPDATE` inside `prismaJourneyOffersRepository.cancelJourney`.
  - Transitioned all active bookings (`PENDING`, `ACCEPTED`, `CONFIRMED`) to `CANCELLED`, released all `SeatReservation` rows (`RELEASED`), restored seat accounting (`reservedSeats = 0, availableSeats = publishedSeats` to satisfy PostgreSQL `chk_journey_offers_seat_capacity`), recorded `BookingStatusHistory` + `AuditLog`, created 100% `RefundTransaction` rows (`REQUESTED`) for any captured payments, and dispatched post-commit BullMQ refund/notification jobs + `booking.cancelled.v1` events.
  - Verified in real PostgreSQL integration tests (`postgres-phase4-concurrency.test.ts` & `postgis-geospatial.test.ts`).

#### `C-2` — Late `payment.captured` webhook on an `EXPIRED` or `CANCELLED` booking rolled back with HTTP `409`

- **Location:** `src/modules/payments/payments.service.ts` (`handleWebhook`)
- **Status:** **FIXED & VERIFIED**
- **Impact (Pre-Fix):** If a passenger completed checkout right as `processBookingExpirationSweep()` marked the booking `EXPIRED`, incoming `payment.captured` webhooks failed `assertValidBookingTransition(EXPIRED -> CONFIRMED)`, rolled back the entire transaction (including `PaymentWebhookEvent`), returned `409`, triggered endless gateway retries, and left captured customer funds unrecorded.
- **Remediation Applied:**
  - Updated `'payment.captured'` webhook handling to check booking & `HELD` reservation validity before confirming. If the booking is `EXPIRED`/`CANCELLED` or reservation hold expired, the handler records `PaymentTransaction.status = CAPTURED`, posts balanced ledger capture entries, atomically creates a 100% `RefundTransaction` (`idempotencyKey = late-capture-refund:{paymentId}`), writes `AuditLog` (`payment.late_capture_auto_refund`), marks `PaymentWebhookEvent` `PROCESSED`, and enqueues `refund-processing`.
  - Verified in real PostgreSQL integration test (`postgres-phase4-concurrency.test.ts`).

---

### High Severity Issues

#### `H-1` — `prisma.config.ts` used pooled `DATABASE_URL` instead of `DATABASE_URL_UNPOOLED` for CLI migrations

- **Location:** `prisma.config.ts`
- **Status:** **FIXED & VERIFIED**
- **Impact:** Neon `DATABASE_URL` uses PgBouncer transaction pooling, which interferes with Prisma advisory locks during `prisma migrate deploy`.
- **Remediation Applied:** Updated `prisma.config.ts` datasource URL to prefer `process.env['DATABASE_URL_UNPOOLED']?.trim()` when present, falling back to `env('DATABASE_URL')`. Verified `prisma migrate status` against PostgreSQL cleanly.

#### `H-2` — `RazorpayPaymentProvider.getPaymentStatus` never returned `providerPaymentId`, breaking reconciliation & missing fail-fast `PAYMENT_PUBLIC_KEY` validation

- **Location:** `src/providers/payments/payment-providers.ts`, `src/config/env.ts`
- **Status:** **FIXED & VERIFIED**
- **Impact:** `reconcilePaymentTransaction` requires `remote.providerPaymentId` when `remote.status === 'captured'`, yet Razorpay's `GET /orders/:id` does not return payment IDs. Additionally, `env.ts` omitted `PAYMENT_PUBLIC_KEY` validation when `PAYMENT_PROVIDER=razorpay`.
- **Remediation Applied:**
  - Extended `RazorpayPaymentProvider.getPaymentStatus` to query `GET /v1/orders/{orderId}/payments` when order status is `'paid'` and extract the captured payment `id`.
  - Added fail-fast validation in `envSchema` (`src/config/env.ts`) requiring `PAYMENT_PUBLIC_KEY`, `PAYMENT_SECRET_KEY`, and `PAYMENT_WEBHOOK_SECRET` when `PAYMENT_PROVIDER=razorpay`.
  - _Remaining Prerequisite:_ Execute against real Razorpay Test Mode keys (see Section 4).

#### `H-3` — `SettlementsService.prepareAgencySettlement` allowed double settlement claims & omitted BullMQ dispatch

- **Location:** `src/modules/settlements/settlements.service.ts`
- **Status:** **FIXED & VERIFIED**
- **Impact:** Calling `POST /settlements/agencies/:agencyId/prepare` with different `[periodStart, periodEnd]` windows allowed creating multiple `PENDING` `SettlementRecord` rows against the exact same payable balance, and never queued `settlement-processing`.
- **Remediation Applied:**
  - Locked the `ledger_accounts` row `FOR UPDATE`, subtracted existing `PENDING` and `PROCESSING` `SettlementRecord.netPayoutMinor` totals from `balanceMinorUnits`, rejected when unencumbered balance `<= 0n` (`NO_SETTLEABLE_BALANCE`), and enqueued `enqueueSettlementProcessingJob` post-commit.
  - Added regression check in `postgres-phase4-concurrency.test.ts`.

#### `H-4` — Socket.IO omitted `accountStatus === ACTIVE` gate and always rejected `journey:{journeyId}` room joins

- **Location:** `src/realtime/socket-auth.ts`, `src/realtime/socket-authorization.ts`, plus `src/modules/journey-offers/journey-offers.service.ts` (`FULL -> PUBLISHED` seat increase gap)
- **Status:** **FIXED & VERIFIED**
- **Impact:** Suspended accounts could connect if `isActive` lagged, and passengers/drivers could not subscribe to `journey:{journeyId}` realtime updates. Additionally, increasing `publishedSeats` on a `FULL` journey left its status stuck at `FULL`.
- **Remediation Applied:**
  - Enforced `authContext.user.accountStatus === ACCOUNT_STATUSES.ACTIVE` in `socket-auth.ts`.
  - Implemented `isJourneyParticipant` in `socket-authorization.ts` (allowing the journey's driver, active agency owner/manager, or passengers with active `PENDING | ACCEPTED | CONFIRMED` bookings).
  - Updated `JourneyOffersService.updateJourney` to reopen `JourneyStatus.FULL -> PUBLISHED` when increased `publishedSeats` creates positive available capacity for a future departure.
  - Verified in `phase4-security.test.ts` (`auth` + `authorizeRoomJoin`).

#### `H-5` — Incomplete External Provider Transports & Active `.env` Startup Mismatch

- **Location:** `src/config/providers.ts`, `src/providers/sms/sms.provider.ts`, `src/providers/email/email.provider.ts`, `.env`
- **Status:** **OPEN / REQUIRES CREDENTIALS & ADAPTERS BEFORE PRODUCTION**
- **Impact:**
  1. Workspace `.env` sets `GOOGLE_CLIENT_ID` without `GOOGLE_CLIENT_SECRET`, failing `parseEnv` on startup.
  2. Workspace `.env` sets `EMAIL_PROVIDER=resend` while `createEmailProvider()` only supports `disabled`, causing driver invitation emails and email notifications to throw when triggered outside `disabled`.
  3. `SMS_PROVIDER` (`twilio`/`msg91`), `EMAIL_PROVIDER` (`resend`/`smtp`/`ses`), and `DOCUMENT_VERIFICATION_PROVIDER` (`digilocker`) transports remain unimplemented; `STRIPE` payment adapter is unimplemented.
- **Exact Remediation Steps:**
  1. Either set valid `GOOGLE_CLIENT_SECRET` or clear `GOOGLE_CLIENT_ID` in `.env`.
  2. Implement and test a real `ResendEmailProvider` (or `SES`/`SMTP` adapter) behind `EmailProvider`, and either configure `EMAIL_PROVIDER=disabled` locally or complete the adapter.
  3. Implement `TwilioSmsProvider` / `Msg91SmsProvider` before production OTP rollout (`SMS_PROVIDER=console-dev` is blocked in production).
  4. Replace hardcoded `DisabledDocumentVerificationProvider` only after DigiLocker/KYC integration and sandbox testing.

---

### Medium Severity Issues

| ID    | Location                                         | Issue & Risk                                                                                                                                                                 | Status & Exact Remediation Steps                                                                                                                                     |
| ----- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `M-1` | `src/config/logger.ts`                           | Missing `req.headers["x-razorpay-signature"]` & `*.signingSecret` in Pino redaction paths                                                                                    | **FIXED** — added both paths to `redactPaths`.                                                                                                                       |
| `M-2` | `src/middleware/rate-limit.ts`                   | Redis store outage during live traffic could bubble Redis errors as HTTP `500` instead of failing open while `/health/ready` reports `503`                                   | **FIXED** — added `passOnStoreError: true` across API, OTP, and search rate limiters.                                                                                |
| `M-3` | `src/modules/settlements/settlements.service.ts` | `getDriverSettlements` / `getAgencySettlements` hardcode `:INR` ledger lookup and lack a driver-side `POST /settlements/me/prepare` endpoint                                 | **OPEN** — accept optional `currency` query param (default `INR`) and add driver payout preparation endpoint once bank/RazorpayX payout account onboarding is added. |
| `M-4` | `src/modules/payments/payments.service.ts`       | `POST /api/v1/payments/orders` does not return non-secret `publicKey` (`PAYMENT_PUBLIC_KEY`) for frontend Checkout initialization                                            | **OPEN** — expose `publicKey` (`env.PAYMENT_PUBLIC_KEY ?? null`, never secrets) inside order creation response when Razorpay Checkout UI is wired.                   |
| `M-5` | `src/app.ts`                                     | CORS `allowedHeaders` permits `Content-Type`, `Authorization`, `X-Request-Id`, `X-Agency-Id`, but omits `X-Idempotency-Key` if frontend migrates idempotency keys to headers | **OPEN** — keep `idempotencyKey` in JSON body (current contract) or add `X-Idempotency-Key` to `cors({ allowedHeaders })` before frontend adoption.                  |

---

### Low Severity Issues

| ID    | Location                                            | Issue & Exact Remediation Steps                                                                                                                                                                                                                                                                      |
| ----- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `L-1` | `src/shared/contracts/openapi.ts`                   | `/health` and `/health/ready` paths are documented under `.../api/v1` server URL instead of root server URL `/health`; document root server entry or separate OpenAPI server override.                                                                                                               |
| `L-2` | `pg` + `@prisma/adapter-pg` during concurrent tests | `pg@8` logs a deprecation warning on overlapping promises sharing a client when tests exit rapidly (`Calling client.query() when the client is already executing`); ensure clean `disconnectDatabase()` on process exit (already present in `server.ts`).                                            |
| `L-3` | API & Worker Co-location (`src/server.ts`)          | `startServer()` currently starts HTTP/Socket.IO servers and all BullMQ workers in one Node process. For multi-replica production scaling, add a dedicated `WORKERS_ENABLED=true/false` flag and separate worker entrypoint so autoscaled HTTP pods don't compete over heavy cron/worker concurrency. |

---

## 3. Neon Migration Deployment Checklist

Use this safe, non-destructive runbook to apply Phases 1–4 migrations cleanly to Neon PostgreSQL:

1. **Backup / Branch First:** Create a Neon snapshot or point-in-time branch before deploying to production.
2. **Verify Connection Strings:**
   - Set `DATABASE_URL` to Neon **pooled** URI (`-pooler...neon.tech/...?sslmode=require`).
   - Set `DATABASE_URL_UNPOOLED` to Neon **direct unpooled** URI (`...?sslmode=require`).
   - `prisma.config.ts` automatically selects `DATABASE_URL_UNPOOLED` for CLI migrations while runtime `pgPool` uses `DATABASE_URL`.
3. **Inspect Pending Migrations (Never Reset):**
   ```bash
   npx prisma migrate status
   ```
   Confirm the exact 4 migrations are tracked:
   - `20261210000000_init_foundation`
   - `20261210120000_phase2_identity_agency_verification_vehicles`
   - `20261210150000_phase3_journey_offers_postgis`
   - `20261210180000_phase4_bookings_reservations_payments_ledger`
4. **Apply Migrations Safely:**
   ```bash
   npm run db:migrate:deploy
   ```
5. **Post-Deploy PostgreSQL Verification Queries (Read-Only):**
   - Verify PostGIS extension: `SELECT extname, extversion FROM pg_extension WHERE extname = 'postgis';`
   - Verify Phase 3 spatial GIST indexes remain present:
     `SELECT indexname FROM pg_indexes WHERE tablename = 'journey_offers' AND indexname LIKE 'idx_journey_offers_%_gist';`
     (Must list `idx_journey_offers_origin_gist`, `idx_journey_offers_destination_gist`, `idx_journey_offers_route_gist`).
   - Verify Phase 4 partial indexes & `CHECK` constraints exist on `bookings`, `seat_reservations`, `payment_transactions`, `refund_transactions`, `ledger_entries`.
6. **Never Run in Staging/Production:** Never run `prisma migrate reset`, `prisma db push --force-reset`, or `prisma migrate dev`.

---

## 4. Razorpay Test-Mode & Sandbox Testing Checklist

> **Current State:** `RazorpayPaymentProvider` (`src/providers/payments/payment-providers.ts`) is code-complete behind `PaymentProvider`, and unit/mock webhook tests pass, **but live Razorpay sandbox testing has NOT been performed yet due to missing merchant keys.**

Before flipping `PAYMENT_PROVIDER=razorpay` in staging:

1. **Configure Test-Mode Credentials (never commit to git):**
   - Set `PAYMENT_PROVIDER=razorpay`
   - Set `PAYMENT_PUBLIC_KEY=rzp_test_...`
   - Set `PAYMENT_SECRET_KEY=<Razorpay Test Key Secret>`
   - Set `PAYMENT_WEBHOOK_SECRET=<Razorpay Webhook Secret>`
   - Set `RAZORPAY` webhook URL in Dashboard → Developers → Webhooks to `https://<staging-domain>/api/v1/payments/webhooks/razorpay` subscribing to `payment.captured`, `payment.failed`, `refund.processed`.
2. **Test Order Creation:**
   - Accept a booking → call `POST /api/v1/payments/orders` → confirm Razorpay Test Dashboard creates an `order_...` for exact integer paise (`Booking.totalAmountMinor`).
3. **Test Checkout Signature Verification:**
   - Complete a test UPI/Card payment via Razorpay Test Checkout → send `{ paymentId, providerOrderId, providerPaymentId, signature }` to `POST /api/v1/payments/verify` → verify booking transitions to `CONFIRMED`, seat reservation to `CONFIRMED`, and `LedgerJournalEntry` balances (`sum(DEBIT) === sum(CREDIT)`).
   - Replay a tampered signature → assert `401 INVALID_PAYMENT_SIGNATURE`.
4. **Test Signed Webhook Ingestion & Idempotency:**
   - Trigger `payment.captured` webhook from Razorpay Dashboard → assert `200 OK` (`duplicate: false` first delivery, `duplicate: true` on second delivery via `payment_webhook_events.providerEventId`).
   - Send invalid `x-razorpay-signature` → assert `401 INVALID_WEBHOOK_SIGNATURE`.
5. **Test Delayed Capture After Expiry (`C-2`):**
   - Let a booking expire before webhook arrives → deliver `payment.captured` → verify `PaymentTransaction` is marked `CAPTURED` and an automatic `RefundTransaction` (`late-capture-refund:...`) is queued.
6. **Test Reconciliation & Refunds:**
   - Pay an order without calling `/verify` → run `paymentsService.reconcilePaymentTransaction` → confirm `GET /orders/{id}/payments` finds captured payment ID and confirms booking.
   - Cancel booking (`>24h`) and verify Razorpay Test Refund API (`POST /payments/{id}/refund`) executes cleanly and posts balanced `PAYMENT_REFUND` ledger entries.

---

## 5. End-to-End Booking & Verification Test Report

All automated checks and real PostgreSQL concurrency/geospatial suites ran **after the final remediation edits**:

| Check Command                                              | Scope / Environment                                                         | Result                                           | Notes                                                                                |
| ---------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `npm run format:check`                                     | Whole repo (Prettier)                                                       | **PASSED** (`exit 0`)                            | `All matched files use Prettier code style!`                                         |
| `npm run typecheck`                                        | Strict ESM TypeScript (`tsc --noEmit`)                                      | **PASSED** (`exit 0`)                            | 0 errors                                                                             |
| `npm run lint`                                             | ESLint `strictTypeChecked` (`eslint .`)                                     | **PASSED** (`exit 0`)                            | 0 errors, 0 warnings                                                                 |
| `npm run build`                                            | Production build (`tsc -p tsconfig.build.json`)                             | **PASSED** (`exit 0`)                            | Clean `dist/` compile                                                                |
| `RUN_POSTGIS_TESTS=true npx vitest run --reporter=verbose` | Docker PostGIS `17-3.5` (`127.0.0.1:5433`) + Redis `7.4` (`127.0.0.1:6379`) | **PASSED — 16/16 files, 67/67 tests, 0 skipped** | Real DB concurrency, PostGIS spatial discovery, security, HTTP contracts & unit math |
| `npx prisma migrate status`                                | Docker PostGIS `127.0.0.1:5433` via `prisma.config.ts`                      | **PASSED** (`4 migrations`)                      | `Database schema is up to date!`                                                     |

### Real PostgreSQL End-to-End Scenarios Verified (`postgres-phase4-concurrency.test.ts` — 3/3)

1. **Concurrent Seat Oversell Prevention:** 10 concurrent passengers booked a 2-seat journey simultaneously → exactly **2 succeeded**, **8 rejected** with `INSUFFICIENT_SEATS`, final `availableSeats = 0`, `reservedSeats = 2`, `status = FULL`.
2. **Seat Hold Expiration:** Expired reservation sweep (`processBookingExpirationSweep`) moved expired booking & reservation to `EXPIRED` and restored `availableSeats = 1`, reopening `JourneyStatus.FULL → PUBLISHED`.
3. **Full Payment Capture, Balanced Ledger, Webhook Security, Overlapping Settlement Guard, Refund & Cascading Journey Cancel:** Verified `55,000` debit = `55,000` credit journal balance, forged webhook `401`, idempotent duplicate webhook `duplicate: true`, overlapping settlement rejection (`NO_SETTLEABLE_BALANCE`), 100% refund + balanced reversal journal, duplicate refund `409`, late-capture auto-refund (`C-2`), and parent journey cancellation cascading cleanly to active bookings and `chk_journey_offers_seat_capacity` (`C-1`).

---

## 6. Staging Deployment Checklist

- [ ] Provision isolated Neon staging database branch & run `npm run db:migrate:deploy` with `DATABASE_URL_UNPOOLED` and verify `idx_journey_offers_*_gist` indexes.
- [ ] Provision managed Redis (AOF enabled, `noeviction` maxmemory policy for BullMQ/Socket.IO safety).
- [ ] Configure non-placeholder `BETTER_AUTH_SECRET` (`>=32` random chars) and set `NODE_ENV=staging` or `production`.
- [ ] Fix active `.env` mismatches: provide both `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` (or unset `GOOGLE_CLIENT_ID`), set `EMAIL_PROVIDER=disabled` (until Resend/SES transport is added), and set `CORS_ALLOWED_ORIGINS` strictly to Passenger, Driver, and Agency Dashboard staging origins (no `*`).
- [ ] Configure Supabase private bucket (`STORAGE_PROVIDER=supabase`) and run a presigned upload + authorized download check; confirm bucket public access remains disabled.
- [ ] Configure Razorpay Test Mode keys (`PAYMENT_PROVIDER=razorpay`) + webhook endpoint and execute Section 4 sandbox checklist.
- [ ] Confirm `/health` returns `200`, `/health/ready` returns `200`, `/api/v1/openapi.json` serves v`0.4.0`, and BullMQ `booking-expiration` / `journey-expiration` schedulers tick cleanly.
- [ ] Do **NOT** begin Phase 5 (live GPS tracking, messaging, ratings, SOS) until Razorpay sandbox, Resend/SMS transport adapters, and staging sign-off are completed.
