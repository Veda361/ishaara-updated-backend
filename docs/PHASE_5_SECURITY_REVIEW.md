# ISHAARA Phase 5 — Security Threat Model & Review

## Threats Mitigated

1. **Location Spoofing & Replay**
   - Rejects `(0,0)`, invalid coordinates, `accuracyMeters > 2000`, stale timestamps (`> TRACKING_MAX_STALE_SECONDS`), future drift (`> 60s`), out-of-order pings, and ground jumps `> 220 km/h` over `> 500m`.
   - Enforces driver session ownership + active/verified/approved driver check + trackable journey state check (`PUBLISHED`, `FULL`, `IN_PROGRESS`) and 60 req/min Redis-backed rate limit.
2. **Unauthorized GPS Access & Coordinate Broadcast Leakage**
   - Tracking REST reads and `journey:{id}` Socket.IO rooms require verified driver ownership, authorized agency manager membership, or eligible passenger booking.
   - Coordinates are never emitted to global or unauthenticated Socket.IO rooms and are purged after `TRACKING_HISTORY_RETENTION_DAYS`.
3. **Conversation IDOR & Private Chat Snooping**
   - Strict `ConversationParticipant` enforcement; agency owners/managers cannot read private passenger-driver conversations (`MESSAGING_ACCESS_DENIED`).
4. **Message XSS, Control-Char Injection, Secret Leakage & Spam**
   - `sanitizeMessageContent` blocks scripts, control bytes, JWT/`Bearer`/payment secret patterns, escapes HTML entities, caps bodies at `1500` chars, enforces unique `idempotencyKey`, and applies a 30 msg/min rate limiter.
5. **Unauthorized SOS Access & Premature Closure**
   - `POST /sos/:id/resolve` and `/close` require `requirePlatformReviewer`; agency managers are tenant-isolated to their own `agencyId`; SOS alerts remain usable even when device GPS permission is denied (`latitude/longitude` nullable).
6. **Rating Manipulation**
   - Server derives direction and `rateeUserId`, blocks pre-completion and self-ratings, prevents duplicates at DB unique key level (`@@unique([bookingId, raterUserId, direction])`), enforces `CHECK (score BETWEEN 1 AND 5)`, and masks reviewer PII.
7. **Support Ticket IDOR & Internal Note Exposure**
   - Cross-tenant and cross-user booking/payment/agency attachment is rejected on ticket creation; `SupportInternalNote` records are never queried or serialized for non-staff callers.
8. **Notification Privacy & Honest Delivery Tracking**
   - Notification payloads contain IDs and event summaries without sensitive tokens or OTPs; preferences govern non-safety channels while SOS overrides chat/marketing mutes; disabled providers record `SKIPPED_DISABLED` rather than fake success.
