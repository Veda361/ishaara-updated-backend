# ISHAARA Cancellation Policy & Refund Lifecycle (Phase 4)

> **Policy Notice:** The schedule implemented in `src/modules/bookings/cancellation-policy.ts` is a configurable technical baseline (`DEFAULT_CANCELLATION_POLICY`). It is not a legal representation of consumer terms; final commercial rules should be approved by legal counsel and externalized before launch.

## Configurable Refund Schedule

When `totalPaidMinor > 0` (booking payment has been `CAPTURED`):

| Cancelled By | Time Before Departure         | Refund Rate (`bps`) | Policy Code                                   |
| ------------ | ----------------------------- | ------------------- | --------------------------------------------- |
| `DRIVER`     | Any                           | `10,000` (100%)     | `PROVIDER_OR_SYSTEM_CANCELLATION_FULL_REFUND` |
| `AGENCY`     | Any                           | `10,000` (100%)     | `PROVIDER_OR_SYSTEM_CANCELLATION_FULL_REFUND` |
| `SYSTEM`     | Any                           | `10,000` (100%)     | `PROVIDER_OR_SYSTEM_CANCELLATION_FULL_REFUND` |
| `PASSENGER`  | `>= 24 hours`                 | `10,000` (100%)     | `PASSENGER_EARLY_24H_FULL_REFUND`             |
| `PASSENGER`  | `>= 2 hours` and `< 24 hours` | `5,000` (50%)       | `PASSENGER_MID_WINDOW_50PCT_REFUND`           |
| `PASSENGER`  | `< 2 hours`                   | `0` (0%)            | `PASSENGER_LATE_WINDOW_NO_REFUND`             |

When `totalPaidMinor === 0` (`PENDING` or unpaid `ACCEPTED` bookings), no refund transaction is created (`UNPAID_NO_REFUND_NEEDED`), and held seats are immediately released.

## Refund Execution Guarantees

- **Server-Computed Amount Only**: Frontend callers cannot pass arbitrary refund amounts; `POST /api/v1/payments/refunds` accepts only `bookingId`, `reason`, and `idempotencyKey`, and computes the exact refundable amount from the captured payment and booking cancellation timestamp.
- **Duplicate Refund Prevention**: Before creating a `RefundTransaction`, `bookings` is locked `FOR UPDATE` and existing active (`REQUESTED`, `PROCESSING`, `SUCCEEDED`) refunds are rejected with `409 DUPLICATE_REFUND`.
- **Transactional Processing**: `PaymentsService.processPendingRefund` locks `refund_transactions` `FOR UPDATE`, executes `PaymentProvider.createRefund` with `idempotencyKey`, marks `RefundTransaction.status = SUCCEEDED`, updates `PaymentTransaction.status` (`REFUNDED` or `PARTIALLY_REFUNDED`), and posts a balanced `REFUND` ledger journal entry.
- **Async Background Safety**: Cancellations with eligible refunds enqueue a `refund-processing` BullMQ job keyed by `refund-${refundId}`.
