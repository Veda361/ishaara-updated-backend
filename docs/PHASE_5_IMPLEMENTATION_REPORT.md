# ISHAARA Backend — Phase 5 Implementation Report

**Phase Scope:** Real-Time GPS Tracking, Approximate Route ETA, Booking-Scoped Messaging, SOS & Safety Incident Management, Post-Journey Ratings, Support Tickets, Notifications & Retention Automation.

---

## 1. Files Created and Modified

### Created Files

- `prisma/migrations/20261210210000_phase5_realtime_tracking_messaging_sos_ratings_support/migration.sql`
- `src/modules/tracking/tracking.schema.ts`
- `src/modules/tracking/tracking.types.ts`
- `src/modules/tracking/tracking.store.ts`
- `src/modules/tracking/eta.service.ts`
- `src/modules/tracking/tracking.service.ts`
- `src/modules/tracking/tracking.controller.ts`
- `src/modules/tracking/tracking.routes.ts`
- `src/modules/messaging/messaging.schema.ts`
- `src/modules/messaging/messaging.types.ts`
- `src/modules/messaging/messaging.service.ts`
- `src/modules/messaging/messaging.controller.ts`
- `src/modules/messaging/messaging.routes.ts`
- `src/modules/sos/sos-state-machine.ts`
- `src/modules/sos/sos.schema.ts`
- `src/modules/sos/sos.service.ts`
- `src/modules/sos/sos.controller.ts`
- `src/modules/sos/sos.routes.ts`
- `src/modules/ratings/ratings.schema.ts`
- `src/modules/ratings/ratings.service.ts`
- `src/modules/ratings/ratings.controller.ts`
- `src/modules/ratings/ratings.routes.ts`
- `src/modules/support/support-state-machine.ts`
- `src/modules/support/support.schema.ts`
- `src/modules/support/support.service.ts`
- `src/modules/support/support.controller.ts`
- `src/modules/support/support.routes.ts`
- `src/modules/notifications/notifications.schema.ts`
- `src/modules/notifications/notifications.service.ts`
- `src/modules/notifications/notifications.controller.ts`
- `src/modules/notifications/notifications.routes.ts`
- `src/realtime/publishers/phase5-events.publisher.ts`
- `src/jobs/producers/phase5-jobs.ts`
- `src/jobs/workers/phase5-workers.ts`
- `src/tests/unit/phase5-domains.test.ts`
- `src/tests/integration/phase5-workflows.test.ts`
- `src/tests/integration/postgres-phase5-realtime.test.ts`
- `src/tests/security/phase5-security.test.ts`
- `docs/TRACKING_ARCHITECTURE.md`
- `docs/REALTIME_EVENTS.md`
- `docs/MESSAGING_ARCHITECTURE.md`
- `docs/SOS_AND_SAFETY.md`
- `docs/RATINGS_AND_REVIEWS.md`
- `docs/SUPPORT_SYSTEM.md`
- `docs/PHASE_5_SECURITY_REVIEW.md`
- `docs/PHASE_5_IMPLEMENTATION_REPORT.md`

### Modified Files

- `prisma/schema.prisma`
- `.env.example`
- `src/config/env.ts`
- `src/middleware/rate-limit.ts`
- `src/realtime/rooms/room-names.ts`
- `src/realtime/events/event-contracts.ts`
- `src/realtime/socket-authorization.ts`
- `src/realtime/socket-server.ts`
- `src/jobs/queues/queue-names.ts`
- `src/jobs/workers/phase4-workers.ts`
- `src/jobs/schedulers/scheduler-registry.ts`
- `src/server.ts`
- `src/app.ts`
- `src/shared/contracts/openapi.ts`

---

## 2. Database Models and Migration Details

- **Migration:** `prisma/migrations/20261210210000_phase5_realtime_tracking_messaging_sos_ratings_support/migration.sql` (additive migration applied cleanly; verified all 3 Phase 3 `idx_journey_offers_*_gist` PostGIS spatial indexes preserved).
- **New Enums:** `TrackingSessionStatus`, `ConversationStatus`, `MessageDeliveryStatus`, `SosIncidentStatus`, `SosIncidentType`, `RatingDirection`, `RatingModerationStatus`, `SupportTicketCategory`, `SupportTicketPriority`, `SupportTicketStatus`, `NotificationChannel`, `NotificationDeliveryStatus`.
- **New Models:**
  - Tracking: `JourneyTrackingSession`, `DriverLocationHistory` (with `expiresAt` retention indexes).
  - Messaging: `Conversation`, `ConversationParticipant`, `Message`, `MessageReceipt`.
  - SOS & Safety: `SosIncident`, `SosIncidentHistory`.
  - Ratings: `Rating` (`@@unique([bookingId, raterUserId, direction])`).
  - Support: `SupportTicket`, `SupportTicketMessage`, `SupportTicketAttachment`, `SupportInternalNote`.
  - Notifications: `NotificationPreference`, `NotificationRecord`.
- **PostgreSQL `CHECK` Constraints Added:** `chk_ratings_score_range` (`1..5`), `chk_support_attachment_positive_size` (`> 0`), `chk_driver_location_coords`, `chk_sos_incident_coords`.

---

## 3. API Endpoint Inventory (`/api/v1`)

| Module            | Method        | Path                                                 | Authorization                                                                                                |
| ----------------- | ------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Tracking**      | `POST`        | `/tracking/location`                                 | Journey owner driver (`ACTIVE`, `VERIFIED`, `APPROVED`) + 60 req/min rate limit                              |
| **Tracking**      | `POST`        | `/tracking/journeys/:journeyId/lifecycle`            | Journey owner driver                                                                                         |
| **Tracking**      | `GET`         | `/tracking/journeys/:journeyId`                      | Journey driver, agency owner/manager, or eligible booking passenger                                          |
| **Tracking**      | `GET`         | `/tracking/journeys/:journeyId/history`              | Journey driver, agency owner/manager, or eligible booking passenger (bounded by retention)                   |
| **Messaging**     | `POST`        | `/conversations`                                     | Booking passenger or journey driver (`ACCEPTED`/`CONFIRMED`/`COMPLETED`)                                     |
| **Messaging**     | `GET`         | `/conversations`                                     | Conversation participant only                                                                                |
| **Messaging**     | `GET`         | `/conversations/:conversationId/messages`            | Conversation participant only                                                                                |
| **Messaging**     | `POST`        | `/conversations/:conversationId/messages`            | Conversation participant only + 30 msg/min rate limit                                                        |
| **Messaging**     | `POST`        | `/conversations/:conversationId/read`                | Conversation participant only                                                                                |
| **Messaging**     | `POST`        | `/conversations/:conversationId/report`              | Conversation participant only                                                                                |
| **Messaging**     | `DELETE`      | `/conversations/:conversationId/messages/:messageId` | Message sender only (soft delete)                                                                            |
| **SOS**           | `POST`        | `/sos`                                               | Active or 24h recent booking/journey participant (GPS optional)                                              |
| **SOS**           | `GET`         | `/sos/me`                                            | Triggered/involved user                                                                                      |
| **SOS**           | `GET`         | `/sos/:incidentId`                                   | Triggered user, booking/journey participant, agency manager, or `isPlatformReviewer`                         |
| **SOS**           | `POST`        | `/sos/:incidentId/acknowledge`                       | `isPlatformReviewer` or active agency owner/manager on `incident.agencyId`                                   |
| **SOS**           | `POST`        | `/sos/:incidentId/escalate`                          | Triggered user, agency manager, or `isPlatformReviewer`                                                      |
| **SOS**           | `POST`        | `/sos/:incidentId/resolve`                           | `isPlatformReviewer` (`requirePlatformReviewer`) only                                                        |
| **SOS**           | `POST`        | `/sos/:incidentId/close`                             | `isPlatformReviewer` (`requirePlatformReviewer`) only                                                        |
| **Ratings**       | `POST`        | `/ratings`                                           | Booking passenger or driver on `COMPLETED` booking only                                                      |
| **Ratings**       | `GET`         | `/ratings/users/:userId`                             | Authenticated user (sanitized public reviews & DB aggregates)                                                |
| **Ratings**       | `GET`         | `/ratings/bookings/:bookingId`                       | Booking passenger, driver, or agency admin                                                                   |
| **Ratings**       | `POST`        | `/ratings/:ratingId/report`                          | Authenticated user                                                                                           |
| **Support**       | `POST`        | `/support/tickets`                                   | Authenticated user (verifies membership/ownership of optional `agencyId`/`bookingId`/`paymentTransactionId`) |
| **Support**       | `GET`         | `/support/tickets/me`                                | Authenticated ticket creator                                                                                 |
| **Support**       | `GET`         | `/support/tickets/:ticketId`                         | Creator, agency admin (if agency-scoped), or `isPlatformReviewer` (`internalNotes` omitted for non-staff)    |
| **Support**       | `POST`        | `/support/tickets/:ticketId/messages`                | Creator, agency admin, or `isPlatformReviewer`                                                               |
| **Support**       | `POST`        | `/support/tickets/:ticketId/attachments`             | Creator, agency admin, or `isPlatformReviewer`                                                               |
| **Support**       | `POST`        | `/support/tickets/:ticketId/internal-notes`          | `isPlatformReviewer` only                                                                                    |
| **Support**       | `POST`        | `/support/tickets/:ticketId/resolve`                 | `isPlatformReviewer` only                                                                                    |
| **Notifications** | `GET`         | `/notifications`                                     | Authenticated user                                                                                           |
| **Notifications** | `POST`        | `/notifications/:notificationId/read`                | Notification owner                                                                                           |
| **Notifications** | `GET` / `PUT` | `/notifications/preferences`                         | Authenticated user                                                                                           |

All routes are documented in `src/shared/contracts/openapi.ts` (`version: 0.5.0`).

---

## 4. Socket.IO Event Inventory

- **Tracking Lifecycle & GPS:** `journey.tracking.started.v1`, `driver.location.updated.v1`, `journey.started.v1`, `journey.arrived.v1`, `journey.completed.v1`, `journey.tracking.stopped.v1` (rooms: `journey:{id}`, `driver:{id}`, `agency:{id}`).
- **Messaging:** `message.created.v1`, `message.delivered.v1`, `message.read.v1`, `conversation.updated.v1` (rooms: `conversation:{id}`, `user:{id}`).
- **SOS:** `sos.activated.v1`, `sos.status.updated.v1` (rooms: `sos:{id}`, `user:{id}`, `agency:{id}`).
- **Authorization:** Verified via `authorizeRoomJoin` in `src/realtime/socket-authorization.ts`; public/global coordinate broadcasts are disabled.

---

## 5. Security Controls Summary

- Anti-spoofing coordinate, accuracy, freshness, ordering, and movement speed-jump checks (`TrackingService`).
- Private 1-to-1 `ConversationParticipant` boundary excluding agency owners from private chats (`MessagingService`), HTML escaping, `<script>` blocking, sensitive token filtering, and rate limits.
- Optional-location SOS safety creation, BullMQ auto-escalation on unacknowledged `OPEN` alerts, and staff-only `resolve`/`close` transitions (`requirePlatformReviewer`).
- Staff-only `SupportInternalNote` access and stripping on ticket reads (`SupportService`).
- DB-computed ratings with 1–5 `CHECK` constraints, completion gate, anti-self-rating, and duplicate unique key enforcement (`RatingsService`).

---

## 6. Verification & Test Results (Exact Observed Counts)

- **Real PostgreSQL + PostGIS + Redis + Socket.IO Adapter Suite (`RUN_POSTGIS_TESTS=true npx vitest run --reporter=verbose`):**
  - **20 / 20 test files passed, 85 / 85 tests passed (0 failed, 0 skipped):**
    - `src/tests/unit/phase5-domains.test.ts`: **7 / 7 passed**
    - `src/tests/integration/phase5-workflows.test.ts`: **3 / 3 passed**
    - `src/tests/security/phase5-security.test.ts`: **6 / 6 passed**
    - `src/tests/integration/postgres-phase5-realtime.test.ts`: **2 / 2 passed** (verified live `Socket.IO` Redis adapter init, room auth, Redis `TrackingRedisStore`, PostgreSQL history persistence & retention cleanup, messaging delivery/read receipts, SOS without GPS + auto-escalation + staff resolution, completed booking ratings, support internal note isolation, and notification preferences/honest disabled email logging)
    - All Phase 1–4 unit, workflow, concurrency (`postgres-phase4-concurrency.test.ts` 3/3), PostGIS (`postgis-geospatial.test.ts` 1/1), and security suites continued passing cleanly (`16` prior files, `67` prior tests + `4` new files, `18` new tests = `85` total).
- **Formatting, TypeCheck, ESLint, Default Test Run & Production Build:** Verified after final documentation edits (see final response summary).

---

## 7. External Integrations Still Requiring Credentials / Implementation

- **SMS (`twilio` / `msg91`):** Only `disabled` and dev-only `console-dev` exist in `src/providers/sms/sms.provider.ts`; live SMS/SOS SMS alerts require implementing and sandbox-testing an SMS adapter.
- **Email (`resend` / `smtp` / `ses`):** Transport adapter beyond `DisabledEmailProvider` in `src/config/providers.ts` requires implementation and sandbox verification (even if `EMAIL_API_KEY` is present in `.env`).
- **Push Notifications (`NotificationProvider`):** `DisabledNotificationProvider` only; FCM/APNs push adapter deferred until mobile push credentials exist.
- **Google Maps / Mapbox (`MAPS_PROVIDER`) & Razorpay (`PAYMENT_PROVIDER`):** Adapters exist in code; live external API testing requires valid API keys.
- **External Emergency / Police Dispatch:** Not connected (`externalPoliceDispatched: false` explicitly recorded on SOS records).

---

## 8. Known Limitations

- Tracking ETA uses `MapsProvider` (cached 60s in Redis) or persisted `JourneyOffer.routeGeoJson` corridor progress; when neither is configured, `approximateEta` is returned as `null` rather than guessing travel times.
- Background notification dispatch relies on Redis + BullMQ workers running cleanly in `src/server.ts`.

---

## 9. Deployment Instructions

1. Ensure Phase 1–5 Prisma migrations (`20261210000000` through `20261210210000`) are applied using Neon's unpooled direct connection (`DATABASE_URL_UNPOOLED`, handled automatically by `prisma.config.ts`) via `npm run db:migrate:deploy`.
2. Verify all 3 PostGIS GIST spatial indexes (`idx_journey_offers_*_gist`) and `chk_*` constraints exist.
3. Configure Redis with `noeviction` memory policy for BullMQ & Socket.IO adapter stability.
4. Configure Phase 5 retention variables (`TRACKING_REDIS_TTL_SECONDS`, `TRACKING_MAX_STALE_SECONDS`, `TRACKING_HISTORY_RETENTION_DAYS`, `SOS_ESCALATION_DELAY_SECONDS`).
5. Deploy `dist/` built via `npm run build` and verify `/health` and `/health/ready` return `200`.

---

## 10. Final Verdict

**PHASE 5 CORE BACKEND READY (WITH EXTERNAL TRANSPORTS EXPLICITLY GATED)**  
All Phase 5 database schemas, REST endpoints, Socket.IO room authorization & Redis adapter events, BullMQ workers/schedulers, security barriers, and tests are complete and verified against real PostgreSQL and Redis. Live external SMS, email, push, and maps delivery remain explicitly disabled/gated until production provider credentials are configured and sandbox-verified.
