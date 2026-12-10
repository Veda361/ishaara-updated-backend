# Background Jobs (BullMQ + Redis)

Long-running external API calls, retries, and scheduled expirations run asynchronously in BullMQ workers (`src/jobs/`) rather than inside HTTP request controllers.

## Configured Queues (`src/jobs/queues/queue-names.ts`)

| Queue                    | Purpose                                  | Default Retries / Backoff                |
| ------------------------ | ---------------------------------------- | ---------------------------------------- |
| `notifications`          | Multi-channel notification fan-out       | 5 attempts, exponential (2s)             |
| `sms-delivery`           | OTP & transactional SMS dispatch         | 3 attempts, exponential (1.5s)           |
| `email-delivery`         | Receipts and agency invites              | 5 attempts, exponential (2s)             |
| `document-verification`  | DigiLocker & document checks             | 5 attempts, exponential (2s)             |
| `journey-expiration`     | Expire stale unpublished/past journeys   | 5 attempts, exponential (2s)             |
| `booking-expiration`     | Expire unpaid/unaccepted booking holds   | 5 attempts, exponential (2s)             |
| `payment-reconciliation` | Reconcile pending payment gateway orders | 5 attempts, exponential (2s)             |
| `refund-processing`      | Process cancellation refunds             | 5 attempts, exponential (2s)             |
| `settlement-processing`  | Agency and driver payout settlements     | 5 attempts, exponential (2s)             |
| `sos-escalation`         | High-priority SOS incident escalations   | 8 attempts, priority 1, exponential (1s) |

## Worker Standards

- All workers must be **idempotent** using domain state checks or PostgreSQL idempotency keys.
- `WorkerRegistry.close()` and `QueueRegistry.close()` drain active jobs cleanly during `SIGINT`/`SIGTERM` shutdown.
