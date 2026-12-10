# ISHAARA Booking Architecture (Phase 4)

## Overview

ISHAARA uses one unified booking lifecycle across both individual-driver journeys and agency-operated journeys. Passengers initiate booking requests against any published `JourneyOffer`; drivers (or authorized agency owners/managers for agency-operated journeys) accept or reject requests; server-verified payments confirm reservations; and BullMQ sweeps expire abandoned unpaid holds.

## Lifecycle State Machine

Implemented in `src/modules/bookings/booking-state-machine.ts`:

```mermaid
stateDiagram-v2
    [*] --> PENDING : POST /bookings (atomic FOR UPDATE seat hold)
    PENDING --> ACCEPTED : POST /bookings/:id/accept (driver or agency admin)
    PENDING --> REJECTED : POST /bookings/:id/reject (releases HELD seats)
    PENDING --> CANCELLED : POST /bookings/:id/cancel (releases HELD seats)
    PENDING --> EXPIRED : BullMQ sweep after TTL (releases HELD seats)
    ACCEPTED --> CONFIRMED : Payment verified/captured (confirms reservation & ledger)
    ACCEPTED --> CANCELLED : POST /bookings/:id/cancel (releases HELD seats)
    ACCEPTED --> EXPIRED : BullMQ sweep after payment window TTL
    CONFIRMED --> COMPLETED : POST /bookings/:id/complete
    CONFIRMED --> CANCELLED : POST /bookings/:id/cancel (releases seats + refund calculation)
    REJECTED --> [*]
    CANCELLED --> [*]
    EXPIRED --> [*]
    COMPLETED --> [*]
```

## Pricing Formula

Fare breakdown is calculated authoritatively on the server inside `BookingsService.createBooking` using the locked `JourneyOffer.farePerSeatMinor`:

- `subtotalMinor = farePerSeatMinor * seatsRequested`
- `platformFeeMinor = Math.round((subtotalMinor * env.PLATFORM_COMMISSION_BPS) / 10_000)`
- `totalAmountMinor = subtotalMinor + platformFeeMinor`

Frontend-supplied amounts are never accepted.

## Idempotency & Duplicate Protection

- Clients supply `idempotencyKey` (`8-128` chars), backed by `bookings.idempotencyKey` (`@unique`). Replaying the same key by the same passenger returns `200 OK` with the existing booking.
- PostgreSQL partial unique index `uniq_active_booking_passenger_journey` prevents a passenger from holding duplicate active (`PENDING`, `ACCEPTED`, `CONFIRMED`) bookings on the same `journeyId`.
- Drivers cannot book their own journeys (`SELF_BOOKING_NOT_ALLOWED`).

## Audit Trail & History

Every transition writes both:

1. A row in `booking_status_history` (`fromStatus`, `toStatus`, `actorUserId`, `reason`).
2. A structured record in `audit_logs` via `recordAuditLog`.

## Agency & Driver Authorization

- **Passengers** can create bookings, list `GET /api/v1/bookings/me`, read their own bookings, and cancel their own active bookings.
- **Drivers** can list `GET /api/v1/bookings/driver/requests` and accept, reject, cancel, or complete bookings belonging to journeys they own—only while their user account is `ACTIVE`, verification is `VERIFIED`, and onboarding is `APPROVED`.
- **Agency Admins** (`AGENCY_OWNER`, `AGENCY_MANAGER`) can view agency-scoped bookings (`GET /api/v1/bookings/agencies/:agencyId` via `createRequireAgencyContext`) and manage bookings for journeys tied to their active, operational, verified agency.
