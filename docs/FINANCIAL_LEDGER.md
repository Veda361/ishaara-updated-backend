# ISHAARA Double-Entry Financial Ledger & Settlements (Phase 4)

## Immutability & Balanced Accounting Invariants

Implemented in `src/modules/ledger/ledger.service.ts` and persisted across `ledger_accounts`, `ledger_journal_entries`, `ledger_entries`, and `settlement_records`:

- Every financial state change creates an immutable `LedgerJournalEntry` (keyed by unique `idempotencyKey`) paired with two or more `LedgerEntry` lines.
- `validateJournalBalance` enforces `SUM(DEBIT) === SUM(CREDIT)` strictly in PostgreSQL `BigInt` minor units (`paise` for `INR`) inside the active transaction (`UNBALANCED_LEDGER_ENTRY` on mismatch, plus DB `CHECK ("amountMinorUnits" > 0)`).
- Historical `LedgerEntry` and `LedgerJournalEntry` rows are append-only (`onDelete: Restrict`); reversals are posted as new counter-entries (e.g., `REFUND`), never in-place edits or deletions.

## Account Types & Normal Balances

| Account Type        | Normal Balance | Account Code Convention                    | Purpose                                              |
| ------------------- | -------------- | ------------------------------------------ | ---------------------------------------------------- |
| `PLATFORM_CLEARING` | Debit          | `PLATFORM_CLEARING:{currency}`             | Gateway receivable / clearing bucket                 |
| `REFUND_RESERVE`    | Debit          | `REFUND_RESERVE:{currency}`                | Tracking refunded gross amounts                      |
| `PLATFORM_REVENUE`  | Credit         | `PLATFORM_REVENUE:{currency}`              | Platform convenience fee (`PLATFORM_COMMISSION_BPS`) |
| `AGENCY_PAYABLE`    | Credit         | `AGENCY_PAYABLE:{agencyId}:{currency}`     | Agency commission share (`AGENCY_COMMISSION_BPS`)    |
| `DRIVER_PAYABLE`    | Credit         | `DRIVER_PAYABLE:{driverUserId}:{currency}` | Net driver earnings payable                          |

## Payment Capture Journal Example (Agency Ride)

For a booking with `subtotalMinor = 50,000`, `platformFeeMinor = 5,000`, `totalAmountMinor = 55,000`, `AGENCY_COMMISSION_BPS = 1500` (15% of subtotal):

- **DEBIT** `PLATFORM_CLEARING:INR` -> `55,000`
- **CREDIT** `PLATFORM_REVENUE:INR` -> `5,000`
- **CREDIT** `AGENCY_PAYABLE:{agencyId}:INR` -> `7,500`
- **CREDIT** `DRIVER_PAYABLE:{driverUserId}:INR` -> `42,500`

Total Debits (`55,000`) = Total Credits (`55,000`).

## Refund Reversal Journal

Proportional reversal reverses `PLATFORM_REVENUE`, `AGENCY_PAYABLE`, and `DRIVER_PAYABLE` on `DEBIT` (absorbing rounding remainder cleanly into driver/platform lines) against `CREDIT` `REFUND_RESERVE:{currency}` (`idempotencyKey = payment-refund:{refundId}`), keeping `SUM(DEBIT) === SUM(CREDIT)` across partial (50%) and full (100%) refunds.

## Settlement Preparation (`src/modules/settlements/`)

- `GET /api/v1/settlements/me` returns the authenticated driver's payable ledger balance and settlement history.
- `GET /api/v1/settlements/agencies/:agencyId` enforces `createRequireAgencyContext(['AGENCY_OWNER', 'AGENCY_MANAGER'])`.
- `POST /api/v1/settlements/agencies/:agencyId/prepare` locks/reads the agency payable ledger account, creates a `SettlementRecord` (`PENDING`), records an audit log, and queues `settlement-processing` via BullMQ.
