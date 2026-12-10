# ISHAARA Phase 5 — In-App Booking Messaging Architecture

## Privacy & Eligibility Model

Conversations (`src/modules/messaging/`) are strictly 1-to-1 (`passengerUserId` <-> `driverUserId`) anchored to an eligible booking (`BookingStatus` in `ACCEPTED`, `CONFIRMED`, `COMPLETED`).

- **Strict Participant Boundary:** Access to `GET`/`POST` endpoints and `conversation:{id}` Socket.IO rooms requires a matching `ConversationParticipant` record. Agency owners and agency managers do **NOT** automatically have read/write access to private passenger-driver conversations (`403 MESSAGING_ACCESS_DENIED`).
- **Idempotent Message Submission:** `POST /api/v1/conversations/:conversationId/messages` requires an `idempotencyKey` (`Messages.idempotencyKey @unique`). Replays by the same sender return the original persisted message cleanly.

## Content Security & Anti-Abuse (`sanitizeMessageContent`)

- Normalizes line endings, trims whitespace, rejects empty bodies, rejects ASCII control characters (`0x00–0x1F`, `0x7F`), and caps messages at `1,500` characters.
- Rejects `<script` tags, `javascript:` URIs, and common credential patterns (`Bearer ...`, `JWT`, `rzp_live_/test_`, `sk_live_/test_`).
- Escapes HTML special characters (`&`, `<`, `>`, `"`, `'`) into `sanitizedBody` for safe rendering across web and mobile clients.
- Message creation is protected by `createMessageRateLimiter()` (`30 messages / 60s` per user/IP via Redis store).

## Read Receipts & Abuse Reporting

- Fetching messages (`GET /conversations/:conversationId/messages`) automatically transitions peer messages in `SENT` status to `DELIVERED` and emits `message.delivered.v1`.
- Calling `POST /conversations/:conversationId/read` marks all unread peer messages `READ`, updates `ConversationParticipant.lastReadAt`, and emits `message.read.v1`.
- Calling `POST /conversations/:conversationId/report` marks the conversation `REPORTED` and creates an immutable `AuditLog` (`messaging.conversation_reported`).
- Senders can soft-delete their own messages (`DELETE /conversations/:conversationId/messages/:messageId`, audited).
