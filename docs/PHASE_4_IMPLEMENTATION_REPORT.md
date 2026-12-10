# ISHAARA Backend — Phase 4 Implementation Report

**Scope:** Booking Lifecycle, Atomic Seat Reservation (`FOR UPDATE`), Payment Provider Abstraction & Webhooks, Double-Entry Financial Ledger, Cancellation & Refunds, Settlements, BullMQ Background Workers, Security & Testing.

---

## 1. Features Implemented

- **Booking Domain (`src/modules/bookings/`)**:
  - Unified booking workflow for both individual-driver and agency-operated `JourneyOffer` records.
  - Explicit state machine (`PENDING`, `ACCEPTED`, `REJECTED`, `CONFIRMED`, `CANCELLED`, `EXPIRED`, `COMPLETED`) with `BookingStatusHistory` and `AuditLog` tracking on every transition.
  - Idempotent booking creation (`idempotencyKey`), duplicate active booking prevention per passenger/journey, self-booking prohibition, and server-side fare/fee computation (`PLATFORM_COMMISSION_BPS`).
  - Active eligibility enforcement preventing suspended/unverified drivers or non-operational agencies from accepting/completing bookings.
- **Atomic Seat Reservation (`src/modules/bookings/seat-reservation.service.ts`)**:
  - Dedicated `SeatReservation` lifecycle (`HELD` -> `CONFIRMED` | `RELEASED` | `EXPIRED`).
  - PostgreSQL transaction + `SELECT ... FOR UPDATE` pessimistic row-level locking on `journey_offers`, `bookings`, and `seat_reservations` to guarantee zero overselling under concurrency and idempotent seat restoration on reject, cancel, or expiration.
- **Payment Provider Abstraction & Webhooks (`src/providers/payments/`, `src/modules/payments/`)**:
  - `PaymentProvider` contract with `DisabledPaymentProvider`, development/test-only `MockPaymentProvider` (blocked when `NODE_ENV === 'production'`), and `RazorpayPaymentProvider` REST + HMAC adapter.
  - Raw-body capture in `src/app.ts` (`express.json({ verify })`) + timing-safe HMAC verification (`verifyWebhook`) + idempotent `payment_webhook_events.providerEventId` deduplication (`PaymentWebhookStatus.IGNORED`).
  - Server-side `verifyAndCapturePayment` enforcing `providerOrderId` binding, `providerPaymentId` uniqueness (anti-replay), and amount/currency equality before confirmation.
- **Double-Entry Financial Ledger (`src/modules/ledger/`)**:
  - Balanced immutable accounting across `LedgerAccount`, `LedgerJournalEntry`, and `LedgerEntry` (`BigInt` minor units).
  - Strict transactional validation (`sum(DEBIT) === sum(CREDIT)` and positive amounts) splitting payments across `PLATFORM_CLEARING`, `PLATFORM_REVENUE`, `AGENCY_PAYABLE`, and `DRIVER_PAYABLE`, plus proportional `PAYMENT_REFUND` reversal journals against `REFUND_RESERVE`.
- **Cancellation & Refunds (`src/modules/bookings/cancellation-policy.ts`, `src/modules/payments/payments.service.ts`)**:
  - Configurable tiered passenger cancellation schedule (`>=24h`: 100%, `2h-24h`: 50%, `<2h`: 0%) and 100% refund on provider/system cancellation of captured payments.
  - Server-computed refund amounts, duplicate refund prevention, and transactional gateway execution.
- **Settlements (`src/modules/settlements/`)**:
  - Driver payable balance/history retrieval and agency-scoped settlement preparation (`AGENCY_OWNER`, `AGENCY_MANAGER`) backed by ledger balances and `AuditLog`.
- **Realtime & Background Processing**:
  - Socket.IO event publishers (`booking.requested.v1`, `booking.accepted.v1`, `booking.confirmed.v1`, `booking.cancelled.v1`, `payment.succeeded.v1`) + room authorization for `booking:{bookingId}` in `src/realtime/socket-authorization.ts`.
  - BullMQ workers and 60s `booking-expiration` scheduler (`processBookingExpirationSweep`, `refund-processing`, `payment-reconciliation`, `settlement-processing`, `notifications`).

---

## 2. Files Created & Modified

### Created Files

- `prisma/migrations/20261210180000_phase4_bookings_reservations_payments_ledger/migration.sql`
- `src/providers/payments/payment-providers.ts`
- `src/modules/bookings/booking-state-machine.ts`
- `src/modules/bookings/cancellation-policy.ts`
- `src/modules/bookings/seat-reservation.service.ts`
- `src/modules/bookings/bookings.schema.ts`
- `src/modules/bookings/bookings.types.ts`
- `src/modules/bookings/bookings.repository.ts`
- `src/modules/bookings/bookings.service.ts`
- `src/modules/bookings/bookings.controller.ts`
- `src/modules/bookings/bookings.routes.ts`
- `src/modules/payments/payments.schema.ts`
- `src/modules/payments/payments.types.ts`
- `src/modules/payments/payments.service.ts`
- `src/modules/payments/payments.controller.ts`
- `src/modules/payments/payments.routes.ts`
- `src/modules/ledger/ledger.types.ts`
- `src/modules/ledger/ledger.service.ts`
- `src/modules/settlements/settlements.schema.ts`
- `src/modules/settlements/settlements.types.ts`
- `src/modules/settlements/settlements.service.ts`
- `src/modules/settlements/settlements.controller.ts`
- `src/modules/settlements/settlements.routes.ts`
- `src/realtime/publishers/booking-events.publisher.ts`
- `src/jobs/producers/phase4-jobs.ts`
- `src/jobs/workers/phase4-workers.ts`
- `src/tests/unit/phase4-finance.test.ts`
- `src/tests/integration/phase4-workflows.test.ts`
- `src/tests/integration/postgres-phase4-concurrency.test.ts`
- `src/tests/security/phase4-security.test.ts`
- `docs/BOOKING_ARCHITECTURE.md`
- `docs/SEAT_RESERVATION.md`
- `docs/PAYMENT_ARCHITECTURE.md`
- `docs/FINANCIAL_LEDGER.md`
- `docs/CANCELLATION_AND_REFUNDS.md`
- `docs/PHASE_4_SECURITY_REVIEW.md`
- `docs/PHASE_4_IMPLEMENTATION_REPORT.md`

### Modified Files

- `prisma/schema.prisma`
- `.env.example`
- `src/config/env.ts`
- `src/config/providers.ts`
- `src/providers/payments/payment.provider.ts`
- `src/shared/types/express.d.ts`
- `src/shared/contracts/openapi.ts`
- `src/realtime/socket-authorization.ts`
- `src/realtime/socket-server.ts`
- `src/jobs/schedulers/scheduler-registry.ts`
- `src/server.ts`
- `src/app.ts`
- `src/tests/setup.ts`

---

## 3. Database Models & Migration

- **Migration:** `prisma/migrations/20261210180000_phase4_bookings_reservations_payments_ledger/migration.sql` (additive migration applied cleanly on top of Phase 1–3 migrations; all three Phase 3 PostGIS GIST spatial indexes verified preserved).
- **New Enums:** `BookingStatus`, `SeatReservationStatus`, `CancelledByRole`, `PaymentStatus`, `PaymentWebhookStatus`, `RefundStatus`, `LedgerAccountType`, `LedgerEntryDirection`, `SettlementStatus`.
- **New Tables:** `bookings`, `seat_reservations`, `booking_status_history`, `payment_transactions`, `payment_webhook_events`, `refund_transactions`, `ledger_accounts`, `ledger_journal_entries`, `ledger_entries`, `settlement_records`.
- **PostgreSQL Partial Indexes & Constraints Added:**
  - `uniq_active_booking_passenger_journey` (`PENDING`, `ACCEPTED`, `CONFIRMED`).
  - `uniq_active_reservation_booking` (`HELD`, `CONFIRMED`).
  - `CHECK` constraints enforcing strictly positive minor amounts and seat counts (`chk_bookings_positive_amounts`, `chk_seat_reservations_positive_seats`, `chk_payment_transactions_positive_amount`, `chk_refund_transactions_positive_amount`, `chk_ledger_entries_positive_amount`).

---

## 4. API Endpoint Inventory (`/api/v1`)

| Method | Path                                      | Auth / Scope                                  | Purpose                                                 |
| ------ | ----------------------------------------- | --------------------------------------------- | ------------------------------------------------------- |
| `POST` | `/bookings`                               | Authenticated Active User                     | Create booking + atomic seat hold (`PENDING`)           |
| `GET`  | `/bookings/me`                            | Authenticated User                            | Paginated passenger booking history                     |
| `GET`  | `/bookings/driver/requests`               | Authenticated Driver                          | Paginated booking requests across driver's journeys     |
| `GET`  | `/bookings/agencies/:agencyId`            | Agency Owner / Manager                        | Agency-scoped booking listing                           |
| `GET`  | `/bookings/:bookingId`                    | Passenger, Journey Driver, or Agency Admin    | Booking details + reservation + status history          |
| `POST` | `/bookings/:bookingId/accept`             | Journey Driver or Agency Admin                | Accept `PENDING` booking request                        |
| `POST` | `/bookings/:bookingId/reject`             | Journey Driver or Agency Admin                | Reject `PENDING` booking and release seats              |
| `POST` | `/bookings/:bookingId/cancel`             | Passenger, Journey Driver, or Agency Admin    | Cancel booking, release seats, evaluate & queue refund  |
| `POST` | `/bookings/:bookingId/complete`           | Journey Driver or Agency Admin                | Mark `CONFIRMED` booking `COMPLETED`                    |
| `POST` | `/payments/orders`                        | Authenticated Booking Passenger               | Create payment order for `ACCEPTED` booking             |
| `POST` | `/payments/verify`                        | Authenticated Booking Passenger               | Verify gateway signature, confirm booking & post ledger |
| `POST` | `/payments/webhooks/:provider`            | Public + HMAC Raw-Body Signature              | Idempotent gateway webhook processing                   |
| `POST` | `/payments/refunds`                       | Authorized Booking Participant / Agency Admin | Request server-computed policy refund                   |
| `GET`  | `/payments/:paymentId`                    | Passenger, Journey Driver, or Agency Admin    | Payment & refund status details                         |
| `GET`  | `/settlements/me`                         | Authenticated Driver                          | Driver payable ledger balance & settlements             |
| `GET`  | `/settlements/agencies/:agencyId`         | Agency Owner / Manager                        | Agency payable ledger balance & settlements             |
| `POST` | `/settlements/agencies/:agencyId/prepare` | Agency Owner / Manager                        | Create settlement record & enqueue payout job           |

All endpoints are registered in `src/shared/contracts/openapi.ts` (`version: 0.4.0`, `/api/v1/openapi.json`, `/api/v1/docs`).

---

## 5. Security Controls Implemented

- PostgreSQL `FOR UPDATE` locking + partial unique indexes + positive `CHECK` constraints prevent concurrent overselling and negative capacities.
- Strict passenger / driver / active-agency tenant isolation across all booking, payment, refund, and settlement endpoints.
- Server-computed order totals (`Booking.totalAmountMinor`) and refund amounts (cancellation policy calculator) ignore client-supplied financial numbers.
- Gateway signature validation (`timingSafeEqual` on raw bytes `req.rawBody`), `providerPaymentId` anti-replay uniqueness, and `PaymentWebhookEvent.providerEventId` idempotency.
- `MockPaymentProvider` rejected in `NODE_ENV=production` at env validation, constructor, and order creation.

---

## 6. Verification & Test Summary

Executed against Docker PostgreSQL (`postgis/postgis:17-3.5` on `127.0.0.1:5433`) and Redis (`redis:7.4-alpine` on `127.0.0.1:6379`) with `RUN_POSTGIS_TESTS=true`:

- **Real PostgreSQL & PostGIS Suite (`RUN_POSTGIS_TESTS=true npx vitest run --reporter=verbose`):**
  - **16 / 16 test files passed, 66 / 66 tests passed (0 skipped, 0 failed):**
    - `postgres-phase4-concurrency.test.ts` (3/3): 10 concurrent passengers booking a 2-seat journey (exactly 2 succeed, 8 rejected with `INSUFFICIENT_SEATS`, `availableSeats = 0`, `status = FULL`); expired reservation sweep releasing seats (`FULL -> PUBLISHED`); full agency payment capture, balanced ledger journal (`55,000 == 55,000`), forged webhook `401` + idempotent replay (`duplicate: true`), agency settlement preparation, full refund processing + balanced reversal journal, and duplicate refund rejection.
    - `postgis-geospatial.test.ts` (1/1): PostGIS spatial queries & corridor discovery verified intact after Phase 4 migration.
    - `phase4-finance.test.ts` (10/10): State machine, cancellation tiers, double-entry ledger balance/split math, mock/disabled provider guards.
    - `phase4-workflows.test.ts` (2/2) & `phase4-security.test.ts` (4/4): HTTP contracts, `rawBody` webhook preservation, IDOR, cross-agency tenant denial, Zod validation (`422`), webhook forgery rejection.
    - All Phase 1–3 unit, integration, and security tests continued to pass.

---

## 7. Environment Variables & Remaining External Integrations

### New / Updated Environment Variables (`.env.example`)

- `PAYMENT_PROVIDER=mock-dev` (`disabled` | `mock-dev` | `razorpay` | `stripe`)
- `PAYMENT_WEBHOOK_SECRET=`
- `SEAT_RESERVATION_TTL_MINUTES=15`
- `PLATFORM_COMMISSION_BPS=1000`
- `AGENCY_COMMISSION_BPS=1500`

### External Integrations Not Yet Configured / Live-Tested

- **Live Payment Gateway (`Razorpay` / `Stripe`):** `RazorpayPaymentProvider` is implemented cleanly behind `PaymentProvider`, and `Stripe` config validation is prepared, but no live merchant sandbox credentials (`PAYMENT_PUBLIC_KEY`, `PAYMENT_SECRET_KEY`, `PAYMENT_WEBHOOK_SECRET`) were configured or exercised against external gateway APIs in this workspace.
- **External Payout Disbursements:** `SettlementRecord` and BullMQ `settlement-processing` queue prepare ledger-backed settlement batches (`PENDING`); automated bank/RazorpayX payout disbursement remains external until payout credentials are configured.
- **Production `.env` / Neon Database:** Migration `20261210180000_phase4_bookings_reservations_payments_ledger` was verified against local Docker PostGIS (`5433`). Run `npm run db:migrate:deploy` against the target Neon database before deploying.

---

## 8. Remaining Work for Phase 5

- Real-time GPS location ingestion & Redis/Socket.IO driver tracking streams (`driver.location.updated.v1`, `journey.started.v1`, `journey.completed.v1`).
- In-app messaging (`messaging`), passenger/driver ratings (`ratings`), SOS incident lifecycle & escalation (`sos`, `sos-escalation`), and support workflows (`support`).
