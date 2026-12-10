# ISHAARA Phase 5 — Support & Incident Ticket System

## Lifecycle & States (`src/modules/support/support-state-machine.ts`)

`OPEN` -> `IN_PROGRESS` | `WAITING_FOR_USER` | `RESOLVED` | `CLOSED` (`CLOSED` is terminal).

## Security & Tenant Isolation

- **Booking & Payment Referencing:** Payment/booking tickets reference existing `Booking` and `PaymentTransaction` records via foreign keys without duplicating financial amounts or statuses; callers must be authorized participants of any referenced booking/payment/agency (`403` otherwise).
- **Agency Isolation:** Agency-scoped tickets can only be created or viewed by verified active members of that exact agency (`AGENCY_OWNER` / `AGENCY_MANAGER`).
- **Internal Staff Note Isolation:** `SupportInternalNote` records (`POST /support/tickets/:ticketId/internal-notes`) are gated behind `requirePlatformReviewer` AND explicitly excluded from Prisma `include` (`internalNotes: actor.isPlatformReviewer ? ... : false`) on `GET /support/tickets/:ticketId`. Non-staff users never see internal notes.
- **Staff-Only Resolution:** `POST /support/tickets/:ticketId/resolve` requires `requirePlatformReviewer`.

## Endpoints (`/api/v1/support`)

- `POST /support/tickets` — Create ticket (`category`, `priority`, `subject`, `description`, optional validated `bookingId`, `paymentTransactionId`, `agencyId`).
- `GET /support/tickets/me` — List creator's tickets (paginated).
- `GET /support/tickets/:ticketId` — Get ticket thread, attachments, linked summary refs (internal notes only for staff).
- `POST /support/tickets/:ticketId/messages` — Append sanitized reply (`WAITING_FOR_USER` on staff reply, `IN_PROGRESS` on user reply).
- `POST /support/tickets/:ticketId/attachments` — Record validated attachment metadata (`image/*` or `application/pdf`, max 10 MB, verifies `storageObjectId` ownership).
- `POST /support/tickets/:ticketId/internal-notes` — Staff-only internal triage note.
- `POST /support/tickets/:ticketId/resolve` — Staff-only resolve/close + user notification dispatch.
