# ISHAARA Phase 5 — Socket.IO Realtime Events & Room Authorization

## Room Authorization Matrix (`src/realtime/socket-authorization.ts`)

Every socket connection passes `createSocketAuthMiddleware`, which verifies the Better Auth session and requires `isActive === true` and `accountStatus === 'ACTIVE'`. Client `room:join` requests are denied by default unless authorized server-side:

| Room Pattern                    | Authorized Principals                                                                                                                        |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `user:{userId}`                 | Exact matching authenticated `userId` only                                                                                                   |
| `driver:{driverProfileId}`      | Authenticated owner of that `DriverProfile`                                                                                                  |
| `agency:{agencyId}`             | Active member of `agencyId`                                                                                                                  |
| `booking:{bookingId}`           | Booking passenger, journey driver, or active `AGENCY_OWNER` / `AGENCY_MANAGER` on `booking.agencyId`                                         |
| `journey:{journeyId}`           | Journey driver, active agency owner/manager, or passenger with `PENDING                                                                      | ACCEPTED | CONFIRMED` booking |
| `conversation:{conversationId}` | Listed `ConversationParticipant` (`passengerUserId` or `driverUserId` ONLY — never automatic agency access)                                  |
| `sos:{incidentId}`              | Triggering user, booking passenger, journey driver, active agency owner/manager on `incident.agencyId`, or `isPlatformReviewer` safety staff |

Exact GPS coordinates are NEVER broadcast to public or global Socket.IO rooms.

## Versioned Event Contracts (`src/realtime/events/event-contracts.ts`)

Every event uses the `RealtimeEventEnvelope<T>` wrapper (`eventId`, `event`, `occurredAt`, optional `correlationId`, `payload`):

- `journey.tracking.started.v1` — `{ journeyId, driverId, startedAt }`
- `driver.location.updated.v1` — `{ driverId, journeyId, latitude, longitude, accuracyMeters?, heading?, speedKmh?, recordedAt?, approximateEta? }`
- `journey.started.v1` — `{ journeyId, driverId?, startedAt }`
- `journey.arrived.v1` — `{ journeyId, driverId?, arrivedAt }`
- `journey.completed.v1` — `{ journeyId, driverId?, completedAt }`
- `journey.tracking.stopped.v1` — `{ journeyId, driverId, stoppedAt }`
- `message.created.v1` — `{ conversationId, messageId, senderUserId, sanitizedBody, createdAt }`
- `message.delivered.v1` — `{ conversationId, messageId, deliveredAt }`
- `message.read.v1` — `{ conversationId, readerUserId, readAt, updatedCount }`
- `conversation.updated.v1` — `{ conversationId, bookingId, lastMessageAt }`
- `sos.activated.v1` — `{ incidentId, triggeredByUserId, bookingId?, journeyId?, agencyId?, incidentType?, latitude?, longitude? }`
- `sos.status.updated.v1` — `{ incidentId, fromStatus, toStatus, updatedAt }`
