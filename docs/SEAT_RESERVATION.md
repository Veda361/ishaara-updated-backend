# ISHAARA Atomic Seat Reservation Domain (Phase 4)

## Authoritative Concurrency Control

ISHAARA never relies on Redis locks or application-level counters to prevent overselling seats. All seat deductions and releases run inside PostgreSQL ACID transactions using pessimistic row-level locking (`SELECT ... FOR UPDATE`) in `src/modules/bookings/seat-reservation.service.ts`.

## Reservation Schema & Constraints

- **`seat_reservations`** links 1-to-1 with `bookings` (`bookingId @unique`) and references `journey_offers` (`journeyId`).
- Status lifecycle: `HELD` -> `CONFIRMED` | `RELEASED` | `EXPIRED`.
- Database `CHECK` constraints enforce positive seat counts (`"seatsCount" > 0`) alongside partial unique index `uniq_active_reservation_booking` for active (`HELD`, `CONFIRMED`) reservations.

## Atomic Seat Hold Flow (`createBooking`)

```mermaid
sequenceDiagram
    participant P1 as Passenger 1
    participant P2 as Passenger 2
    participant PG as PostgreSQL (journey_offers + seat_reservations)
    P1->>PG: BEGIN TX & SELECT ... FROM journey_offers WHERE id=$1 FOR UPDATE
    P2->>PG: BEGIN TX & SELECT ... FROM journey_offers WHERE id=$1 FOR UPDATE (waits on lock)
    PG-->>P1: availableSeats = 1 >= 1 requested
    P1->>PG: UPDATE journey_offers SET availableSeats=0, reservedSeats+=1, status='FULL'
    P1->>PG: INSERT bookings + seat_reservations (status='HELD') & COMMIT
    PG-->>P2: Lock acquired -> availableSeats = 0, status = 'FULL'
    P2-->>P2: Rollback -> 409 INSUFFICIENT_SEATS
```

## Confirmation & Expiration Flow

1. **Payment Capture (`confirmSeatReservation`)**: Locks the `seat_reservations` row `FOR UPDATE`, verifies status is `HELD` and `expiresAt > now()`, and transitions it to `CONFIRMED` with `confirmedAt`.
2. **Idempotent Release (`releaseSeatReservation`)**: Locks `seat_reservations` `FOR UPDATE`. If already `RELEASED` or `EXPIRED`, exits cleanly without double-incrementing seats. Otherwise locks `journey_offers` `FOR UPDATE`, clamps `reservedSeats = Math.max(0, reservedSeats - seatsCount)` and `availableSeats = Math.min(publishedSeats, availableSeats + seatsCount)`, and reopens `JourneyStatus.FULL -> PUBLISHED` when future departure seats become positive.
3. **Background Hold Expiration**: BullMQ scheduler triggers `processBookingExpirationSweep()` every 60 seconds (`booking-expiration` queue) to expire unpaid `PENDING` / `ACCEPTED` bookings past `expiresAt` and invalidate Redis journey search cache (`journeySearchCache.invalidateSearchCache()`).
