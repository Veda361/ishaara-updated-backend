# ISHAARA Backend — Phase 6 Financial Operations

## 1. Core Financial Distinctions

ISHAARA separates financial metrics across every API contract and aggregation:

- **Gross Booking Value:** Total `totalAmountMinor` across `CONFIRMED` and `COMPLETED` bookings. Never labeled as platform revenue.
- **Captured Payments:** Gateway-verified `PaymentTransaction` totals (`CAPTURED`, `PARTIALLY_REFUNDED`, `REFUNDED`).
- **Refunds Volume:** `SUCCEEDED` `RefundTransaction` amounts credited against `REFUND_RESERVE` and apportioned across revenue/payables.
- **Platform Commission Revenue:** Platform service fee (`platformFeeMinor` / `PLATFORM_REVENUE:{currency}` ledger balance).
- **Outstanding Payables:** Authoritative `DRIVER_PAYABLE` and `AGENCY_PAYABLE` ledger account balances (`balanceMinorUnits`).
- **Pending & Settled Settlements:** `SettlementRecord` batches awaiting or completed for payout (`automatedBankPayoutsEnabled: false` until a live payout gateway adapter is integrated).

---

## 2. Ledger Immutability & Compensating Entries

- Both `ledger_journal_entries` and `ledger_entries` are append-only.
- Additive Phase 6 database triggers (`trg_ledger_journal_entries_immutable_update`, `trg_ledger_entries_immutable_update`) block direct SQL `UPDATE` mutations at the PostgreSQL level.
- Any post-hoc financial adjustment uses `LedgerService.postCompensatingJournalEntry(...)`, enforcing `SUM(DEBIT) == SUM(CREDIT)`, distinct accounts, same currency, and idempotency keys.

---

## 3. Finance Operations Endpoints (`/api/v1/finance-ops`)

All routes require `platform:finance:read`:

- `GET /finance-ops/dashboard` — Date-range & currency-grouped overview.
- `GET /finance-ops/failed-payments` — Paginated failed/declined payment investigation with booking context.
- `GET /finance-ops/refunds` — Currency & status refund monitoring.
- `GET /finance-ops/settlements` — Settlement status batches.
- `GET /finance-ops/payables/agencies` — Paginated agency payable ledger balances.
- `GET /finance-ops/payables/drivers` — Paginated driver payable ledger balances.
- `GET /finance-ops/commissions` — Date-range platform & agency commission summary.
