# ISHAARA Phase 4 Security Review

## Controls Reviewed & Implemented

1. **Overbooking & Concurrent Race Prevention**
   - `SeatReservationService` acquires PostgreSQL `FOR UPDATE` row locks on `journey_offers`, `bookings`, and `seat_reservations` inside ACID transactions.
   - `CHECK` constraints (`chk_bookings_positive_amounts`, `chk_seat_reservations_positive_seats`, `chk_payment_transactions_positive_amount`, `chk_refund_transactions_positive_amount`, `chk_ledger_entries_positive_amount`) and partial unique indexes (`uniq_active_booking_passenger_journey`, `uniq_active_reservation_booking`) enforce capacity and uniqueness at the database layer.
2. **Broken Object Level Authorization (BOLA / IDOR)**
   - Booking reads (`GET /bookings/:bookingId`), payments (`GET /payments/:paymentId`), verification (`POST /payments/verify`), cancellations, and refunds explicitly validate ownership against authenticated `req.auth.user.id` or active verified agency membership (`AGENCY_OWNER` / `AGENCY_MANAGER`).
3. **Cross-Agency Tenant Isolation**
   - `GET /bookings/agencies/:agencyId`, `GET /settlements/agencies/:agencyId`, and `POST /settlements/agencies/:agencyId/prepare` are protected by `createRequireAgencyContext([AGENCY_OWNER, AGENCY_MANAGER])`, deriving tenant authorization solely from server-side `agency_memberships` + active `agencies` records.
4. **Driver & Agency Operational Status Enforcement**
   - Suspended, unverified, or inactive drivers and agencies are blocked from creating or accepting bookings (`BookingsService.assertDriverOrAgencyCanManageBooking`).
5. **Payment Tampering & Replay Protection**
   - `PaymentTransaction.providerPaymentId` and `idempotencyKey` are unique at the PostgreSQL layer.
   - Order amounts and currencies are read solely from `Booking` (`totalAmountMinor`) rather than client payloads.
   - `MockPaymentProvider` cannot be constructed or invoked when `NODE_ENV === 'production'` (enforced both in `src/config/env.ts` and `MockPaymentProvider`).
6. **Webhook Signature Forgery & Replay Protection**
   - `express.json({ verify })` stores exact raw bytes on `req.rawBody` prior to JSON parsing.
   - `verifyHmacSignature` compares digests using `crypto.timingSafeEqual`; missing or invalid signatures return `401 INVALID_WEBHOOK_SIGNATURE`.
   - `payment_webhook_events.providerEventId` unique index prevents duplicate processing of replayed webhooks (`PaymentWebhookStatus.IGNORED`).
7. **Financial Integrity & Audit Logging**
   - `LedgerService.validateJournalBalance` rejects unbalanced (`DEBIT != CREDIT`), single-line, or non-positive journal postings inside the same transaction as payment capture / refund finalization.
   - All sensitive transitions (booking create, accept, reject, cancel, expire, payment order, capture, refund request, settlement prepare) emit structured entries to `audit_logs`.

## Security Verification Coverage

Tested in `src/tests/security/phase4-security.test.ts`, `src/tests/unit/phase4-finance.test.ts`, and `src/tests/integration/postgres-phase4-concurrency.test.ts`.
