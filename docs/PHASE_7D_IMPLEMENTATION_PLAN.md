# ISHAARA — Phase 7D Implementation Plan

**Phase:** 7D — Passenger Live End-to-End Backend Integration  
**Workspace:** `/home/dev/updated-ishaara`  
**Status:** Audit Complete -> Approved Plan for Execution

---

## 1. Executive Summary

Phase 7C restored authoritative Better Auth sessions, role-aware route guards, Passenger profile completion/editing, Driver onboarding restoration, and Agency invitation acceptance. Phase 7D replaces all remaining mock Passenger workflows in `ishara-web-next` with live integrations backed by `ishara-updated-backend`, `@ishaara/shared-types`, and `@ishaara/api-client`, without altering the existing Figma-derived UI design tokens, CSS Modules layout structure, or Phase 1-6 backend invariants.

### Verified Infrastructure & Provider Configuration (`.env` audit — values redacted)

- **Backend API:** Express 5 (`http://localhost:3001/api/v1`) + Socket.IO Redis adapter (`ws://localhost:3001`)
- **Passenger/Driver Web:** Next.js 15 App Router (`http://localhost:3000`, CORS & Better Auth trusted origins allowlisted)
- **Database:** PostgreSQL + PostGIS + Prisma 7 (6 migrations present)
- **Cache/Queues:** Redis + BullMQ
- **Payments:** `PAYMENT_PROVIDER=razorpay` (`PAYMENT_PUBLIC_KEY` populated; test sandbox credentials configured; private `PAYMENT_SECRET_KEY` and `PAYMENT_WEBHOOK_SECRET` never exposed to browser)
- **Push:** `PUSH_PROVIDER=fcm` (`FIREBASE_WEB_*` & `FCM_*` populated in backend; service account stays server-only)
- **Maps:** `MAPS_PROVIDER=mock-dev` (development routing mode explicit; rejected in production)

---

## 2. Backend Capability & Endpoint Audit

| Domain                       | Backend Route Prefix    | Verified Exact Endpoints & Schemas                                                                                                                                                                                                                    | Envelope                                                                                                       |
| ---------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Journey Discovery**        | `/api/v1/journeys`      | `POST /search` (`pickup`, `destination`, `departureTime`, `departureWindowMinutes`, `passengerCount`, `maxPickupDetourMeters`, `maxDestinationDetourMeters`, `vehicleCategories?`, `maxFarePerSeatMinor?`, `page`, `limit`), `GET /:journeyId/route`  | `sendPaginated` (`data: MatchedJourneyResult[]`, `meta.pagination`) & `sendSuccess` (`PublicJourneyRouteView`) |
| **Bookings**                 | `/api/v1/bookings`      | `POST /` (`journeyId`, `seatsRequested`, `pickupLabel`, `pickupCoordinates`, `dropoffLabel`, `dropoffCoordinates`, `idempotencyKey`), `GET /me`, `GET /:bookingId`, `POST /:bookingId/cancel` (`reason`)                                              | `sendCreated` / `sendPaginated` / `sendSuccess` (`BookingSummaryDto`)                                          |
| **Payments**                 | `/api/v1/payments`      | `POST /orders` (`bookingId`, `idempotencyKey`), `POST /verify` (`paymentId`, `providerOrderId`, `providerPaymentId`, `signature`), `POST /refunds` (`bookingId`, `reason`, `idempotencyKey`), `GET /me`, `GET /:paymentId`                            | `sendCreated` / `sendPaginated` / `sendSuccess` (`PaymentTransactionDto`, `RefundTransactionDto`)              |
| **Live Tracking**            | `/api/v1/tracking`      | `GET /journeys/:journeyId`, `GET /journeys/:journeyId/history`                                                                                                                                                                                        | `sendSuccess` (`JourneyTrackingStateDto`, `LocationHistoryPointDto[]`)                                         |
| **Conversations & Chat**     | `/api/v1/conversations` | `POST /` (`bookingId`), `GET /`, `GET /:conversationId/messages`, `POST /:conversationId/messages` (`body`, `idempotencyKey`), `POST /:conversationId/read`, `POST /:conversationId/report` (`reason`), `DELETE /:conversationId/messages/:messageId` | `sendCreated` / `sendSuccess` / `sendPaginated` (`ConversationSummaryDto`, `MessageDto`)                       |
| **SOS Safety**               | `/api/v1/sos`           | `POST /` (`bookingId?`, `journeyId?`, `incidentType`, `coordinates?`, `description?`, `idempotencyKey`), `GET /me`, `GET /:incidentId`, `POST /:incidentId/escalate` (`notes?`)                                                                       | `sendCreated` / `sendSuccess` (`SosIncidentDto`)                                                               |
| **Ratings & Reviews**        | `/api/v1/ratings`       | `POST /` (`bookingId`, `score`, `reviewText?`), `GET /users/:userId`, `GET /bookings/:bookingId`, `POST /:ratingId/report` (`reason`)                                                                                                                 | `sendCreated` / `sendPaginated` / `sendSuccess`                                                                |
| **Support Tickets**          | `/api/v1/support`       | `POST /tickets` (`category`, `priority?`, `subject`, `description`, `bookingId?`, `paymentTransactionId?`), `GET /tickets/me`, `GET /tickets/:ticketId`, `POST /tickets/:ticketId/messages` (`body`)                                                  | `sendCreated` / `sendPaginated` / `sendSuccess`                                                                |
| **Notifications & Web Push** | `/api/v1/notifications` | `GET /`, `POST /:notificationId/read`, `GET/PUT /preferences`, `GET/POST /device-tokens`, `DELETE /device-tokens/:tokenId`, `GET /push-config`                                                                                                        | `sendPaginated` / `sendSuccess` / `sendCreated`                                                                |

### Identified Gaps Requiring Minimal Alignment

1. **Public Razorpay Key Exposure on Payment Order Creation (Backend):**  
   `POST /api/v1/payments/orders` currently returns `PaymentTransactionDto` without a public checkout config object. We will add optional non-secret `checkout?: { providerName: string; publicKey: string | null }` (populated with `env.PAYMENT_PUBLIC_KEY` only when `PAYMENT_PROVIDER === 'razorpay'`) inside `PaymentTransactionDto` so `ishara-web-next` can open Razorpay Checkout without hardcoding keys or touching private secrets (`PAYMENT_SECRET_KEY`, `PAYMENT_WEBHOOK_SECRET`).
2. **Coordinate-Backed Stop Catalog (`mockPassengerData.ts` Refactor):**  
   `CAMPUS_STOPS` currently lacks `latitude`/`longitude`. We will convert `mockPassengerData.ts` into a clean static geographic catalog (`CAMPUS_STOPS` with verified Jhansi coordinates + `REVIEW_FEEDBACK_TAGS`) and remove `MOCK_AVAILABLE_RIDES`, `INITIAL_PASSENGER_BOOKINGS`, `MOCK_WALLET_BALANCE_INR`, `INITIAL_PASSENGER_NOTIFICATIONS`, and `MOCK_RIDE_HISTORY_ENTRIES`.
3. **Firebase Web SDK in `ishara-web-next`:**  
   Install `firebase` (`^13.5.0`, matching backend dependency) in `ishara-web-next` for Web Push token registration, foreground message listeners, and `public/firebase-messaging-sw.js`, initialized dynamically from `GET /api/v1/notifications/push-config`.

---

## 3. Passenger Screen-to-Endpoint Mapping

| Frontend Route / Screen                                                                                                                | Current State                                                                      | Phase 7D Integration Target                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/passenger/dashboard` (`StudentDashboardScreen`)                                                                                      | Mock stops, mock wallet balance, mock bookings                                     | Live `bookings.listMine()`, live `notifications.list()`, stop catalog + recent non-sensitive stop IDs                                                                                                                                                                                                                                                                        |
| `/passenger/search` (`RideSearchScreen`)                                                                                               | Updates search context + saves to `sessionStorage`                                 | Search state in React memory + coordinate-validated stop selection -> navigates to `/passenger/rides`                                                                                                                                                                                                                                                                        |
| `/passenger/rides` (`RideResultsScreen`)                                                                                               | Calls invalid `GET /passenger/rides/search` & falls back to `MOCK_AVAILABLE_RIDES` | Live `POST /api/v1/journeys/search` via `@ishaara/api-client`, loading/empty/error states, unified individual & agency badges, route/seat/fare comparison                                                                                                                                                                                                                    |
| `/passenger/rides/[rideId]` (`RideDetailsScreen`)                                                                                      | Reads ride from `usePassenger` mock/fallback array                                 | Fetches `GET /api/v1/journeys/:journeyId/route` + cached matched search item -> creates booking via `POST /api/v1/bookings` with idempotency key & requested seats                                                                                                                                                                                                           |
| `/passenger/rides/[rideId]/route` (`RouteStopsScreen`)                                                                                 | Mock stop list                                                                     | Renders real `originLabel`, `destinationLabel`, distance, duration, `routeGeoJson` summary from `GET /api/v1/journeys/:journeyId/route`                                                                                                                                                                                                                                      |
| `/passenger/bookings/[bookingId]/fare` (`FareDetailsScreen`)                                                                           | Mock fare breakdown                                                                | Displays server-computed `farePerSeatMinor`, `subtotalMinor`, `platformFeeMinor`, `totalAmountMinor`, booking status (`PENDING` -> awaiting driver vs `ACCEPTED` -> ready to pay)                                                                                                                                                                                            |
| `/passenger/bookings/[bookingId]/payment` (`PaymentMethodScreen`)                                                                      | Mock UPI/Card/Wallet buttons + fake immediate confirmation                         | Creates order `POST /api/v1/payments/orders`, opens Razorpay Checkout script (using public key from backend), verifies via `POST /api/v1/payments/verify`, polls `GET /api/v1/payments/:paymentId` & `GET /api/v1/bookings/:bookingId`. Explicit failed/cancelled/pending state; never fakes confirmation                                                                    |
| `/passenger/bookings/[bookingId]/success` (`PaymentSuccessScreen`)                                                                     | Mock confirmed booking summary                                                     | Displays backend-verified `CONFIRMED` booking + payment transaction receipt                                                                                                                                                                                                                                                                                                  |
| `/passenger/requests/[requestId]` (`RequestStatusScreen`)                                                                              | Fake `sessionStorage` + hardcoded transitions                                      | Displays authoritative `GET /api/v1/bookings/:bookingId`, seat reservation expiry countdown, cancel (`POST /bookings/:id/cancel`), live Socket.IO `booking.*` updates, link to payment when `ACCEPTED`, live tracking & booking chat when `ACCEPTED`/`CONFIRMED`                                                                                                             |
| `/passenger/my-rides` (`MyRidesScreen`)                                                                                                | Mock active bookings & fake driver ETA                                             | Authoritative bookings from `GET /api/v1/bookings/me`, live tracking via Socket.IO `driver.location.updated.v1` + `GET /api/v1/tracking/journeys/:journeyId` (marking ETA approximate), embedded booking chat drawer (`conversations.*`), cancel flow                                                                                                                        |
| `/passenger/history` (`PassengerRideHistoryScreen`)                                                                                    | `MOCK_RIDE_HISTORY_ENTRIES`                                                        | Live `GET /api/v1/bookings/me` filtered to `COMPLETED`, `CANCELLED`, `REJECTED`, `EXPIRED` with real payment/refund info + link to `RideReviewScreen` / receipts                                                                                                                                                                                                             |
| `/passenger/sos` (`PassengerSosActiveScreen`)                                                                                          | Local mock SOS timer & fake dispatch                                               | Live `POST /api/v1/sos`, `GET /api/v1/sos/me`, `GET /api/v1/sos/:incidentId`, `POST /api/v1/sos/:incidentId/escalate`, Socket.IO `sos.status.updated.v1`, explicit disclosure when `emergencyContactsNotified.externalPoliceDispatched === false`                                                                                                                            |
| `/passenger/bookings/[bookingId]/review` (`RideReviewScreen`)                                                                          | Local mock review state                                                            | Checks `GET /api/v1/ratings/bookings/:bookingId`, submits `POST /api/v1/ratings`, blocks duplicate or non-completed booking ratings cleanly                                                                                                                                                                                                                                  |
| `/passenger/notifications` (`PassengerNotificationsScreen`)                                                                            | `INITIAL_PASSENGER_NOTIFICATIONS`                                                  | Live `GET /api/v1/notifications`, `POST /api/v1/notifications/:id/read`, realtime `notification.created.v1`, web push opt-in banner & safe internal deep links                                                                                                                                                                                                               |
| `/passenger/saved-locations`, `/passenger/payment-methods`, `/passenger/support`, `/passenger/settings` (`PassengerProfileSubScreens`) | Mock wallet, fake support alerts, mock toggles                                     | Real `GET /api/v1/payments/me` receipts/refunds, real Support Tickets (`POST /support/tickets`, `GET /support/tickets/me`, thread messages), real Notification Preferences (`GET/PUT /notifications/preferences`) + Push Device Tokens (`GET/POST/DELETE /notifications/device-tokens`), clearly scoped Saved Locations UI without claiming backend persistence where absent |

---

## 4. Realtime & Socket.IO Authorization Plan

1. Initialize Socket.IO client via `createIshaaraSocketClient({ baseUrl: API_BASE_URL })` with `withCredentials: true` and `transports: ['websocket', 'polling']`.
2. Join rooms strictly as authorized by `ishara-updated-backend/src/realtime/socket-authorization.ts`:
   - `user:${user.id}` — `booking.*`, `payment.succeeded.v1`, `notification.created.v1`, `sos.*`
   - `journey:${journeyId}` — `driver.location.updated.v1`, `journey.tracking.started.v1`, `journey.started.v1`, `journey.arrived.v1`, `journey.completed.v1`, `journey.tracking.stopped.v1` (server verifies `ACCEPTED`/`CONFIRMED` booking before allowing join)
   - `booking:${bookingId}` — booking & tracking context events
   - `conversation:${conversationId}` — `message.created.v1`, `message.delivered.v1`, `message.read.v1`, `conversation.updated.v1`
   - `sos:${incidentId}` — `sos.status.updated.v1`, `sos.escalated.v1`, `sos.resolved.v1`
3. Surface connection status (`connected`, `reconnecting`, `error`, `disconnected`) in live tracking and chat headers, and re-fetch authoritative REST state on reconnect so missed events never leave stale UI state.

---

## 5. Firebase Web Push Plan

1. Fetch public config from `GET /api/v1/notifications/push-config`.
2. When `configured === true` and browser supports `Notification` + `serviceWorker`, dynamically initialize Firebase App & `getMessaging`, register `/firebase-messaging-sw.js` passing sanitized public config via URL/message only (never admin keys), request `Notification.requestPermission()`, retrieve FCM token using `vapidKey`, and register with `POST /api/v1/notifications/device-tokens` (`platform: 'WEB', providerName: 'fcm'`).
3. Support token revocation via `DELETE /api/v1/notifications/device-tokens/:tokenId` on toggle-off / sign-out cleanup and validate notification deep links strictly against an internal `/passenger/*` allowlist before navigation.

---

## 6. Security Rules & Constraints

- Zero sensitive business/session/payment state in `localStorage` or `sessionStorage`.
- Never trust client-calculated fares, seat counts, payment verification callbacks, booking ownership, or rating eligibility.
- Never allow mock payment completion or simulated police dispatch on live paths.
- Keep `ishara-web-next` CSS Modules + `tokens.css` untouched in layout/theme architecture.

---

## 7. Implementation Sequence & Verification Strategy

1. **Step 1 (Done):** Code & schema audit + this plan (`PHASE_7D_IMPLEMENTATION_PLAN.md`).
2. **Step 2:** Extend `@ishaara/shared-types` & `@ishaara/api-client` with full Zod-validated Phase 7D contracts; build & test both packages.
3. **Step 3:** Minimal backend alignment (`PaymentTransactionDto.checkout` non-secret Razorpay public key on `createPaymentOrder` + OpenAPI update + backend unit/integration tests + check PostgreSQL concurrency/security tests).
4. **Step 4:** Remove mock workflows in `ishara-web-next` and integrate Journey Discovery, Booking lifecycle, and Razorpay Checkout across Passenger screens.
5. **Step 5:** Integrate Socket.IO live tracking, Booking Chat, and live SOS workflow.
6. **Step 6:** Integrate Ratings, Support Tickets, Notifications, and Firebase Web Push (`firebase` + service worker).
7. **Step 7:** Write and execute comprehensive tests (shared packages, backend Vitest/Supertest/concurrency/security, frontend Vitest service/hook/component/chat/payment/tracking tests), verify all builds/linters/typechecks, and publish all 5 Phase 7D deliverable docs.
