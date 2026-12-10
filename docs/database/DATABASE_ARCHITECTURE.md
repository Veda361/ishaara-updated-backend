# Database Architecture

PostgreSQL 17 with PostGIS is ISHAARA's single authoritative transactional store. Redis is used strictly for caching, presence, rate limiting, Socket.IO scaling, and BullMQ job queues.

## Phase 1 Foundation Models (Implemented in `prisma/schema.prisma`)

- `User` (`users`): Core Better Auth identity + `phoneNumber`, `phoneNumberVerified`, `globalRole`, `isActive`.
- `Session` (`sessions`), `Account` (`accounts`), `Verification` (`verifications`): Better Auth session and OTP verification persistence.
- `PassengerProfile` (`passenger_profiles`): Passenger emergency contact and profile metadata.
- `DriverProfile` (`driver_profiles`): Driver verification status, licence hash, and platform approval flag.
- `Agency` (`agencies`): Registered transport agency entity.
- `AgencyMembership` (`agency_memberships`): Scoped roles (`AGENCY_OWNER`, `AGENCY_MANAGER`, `AGENCY_DRIVER`) linking users to agencies.
- `AgencyDriver` (`agency_drivers`): Agency-specific driver approval and journey publishing permissions.
- `AgencyInvitation` (`agency_invitations`): Phone-based invitations with hashed tokens and expiration timestamps.
- `AuditLog` (`audit_logs`): Immutable security/compliance audit trail.
- `OutboxEvent` (`outbox_events`): Transactional outbox table for reliable asynchronous event dispatch.

## Future Phase 2+ Model Boundaries

| Domain     | Planned Models                                      | Boundary Notes                                                                                         |
| ---------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Fleet      | `Vehicle`, `VehicleAssignment`                      | Owned by `vehicles` & `fleet`; enforces single active driver assignment per vehicle window             |
| Journeys   | `JourneyOffer`, `JourneyStop`, `JourneyMatch`       | Owned by `journey-offers`, `journey-discovery`, `journey-matching`; includes PostGIS geography columns |
| Bookings   | `Booking`, `SeatReservation`                        | Owned by `bookings`; uses PostgreSQL row locks / transactional seat counters to prevent overbooking    |
| Financials | `Payment`, `Refund`, `LedgerAccount`, `LedgerEntry` | Owned by `payments`, `ledger`, `settlements`; double-entry immutable accounting                        |
| Operations | `Notification`, `SOSIncident`                       | Owned by `notifications`, `sos`; `SOSIncident` includes PostGIS point coordinates                      |
