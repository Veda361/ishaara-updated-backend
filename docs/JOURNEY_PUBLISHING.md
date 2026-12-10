# Journey Publishing & Seat Capacity Architecture

## Unified `JourneyOffer` Model

Both **Individual Drivers** and **Agency-Managed Drivers** publish into the single `journey_offers` table (`providerType: INDIVIDUAL | AGENCY`), preventing duplicate discovery pipelines or split seat accounting.

## Lifecycle State Machine (`src/modules/journey-offers/journey-state-machine.ts`)

- `DRAFT` -> `PUBLISHED` | `CANCELLED`
- `PUBLISHED` -> `FULL` | `IN_PROGRESS` | `CANCELLED` | `EXPIRED`
- `FULL` -> `PUBLISHED` | `IN_PROGRESS` | `CANCELLED` | `EXPIRED`
- `IN_PROGRESS` -> `COMPLETED` | `CANCELLED`

Once published, critical fields (`origin`, `destination`, `departureTime`) are locked (`409 CRITICAL_FIELDS_LOCKED_AFTER_PUBLISH`), while fare, available seats (never below `reservedSeats`), and detour tolerances remain editable.

## Publishing Eligibility (`src/modules/journey-offers/journey-eligibility.ts`)

- **Individual Driver:** Account `ACTIVE`, `DriverProfile.isPlatformApproved === true`, `workflowStatus === APPROVED`, owns the vehicle (`ownerDriverProfileId`), and vehicle is `APPROVED` + `ACTIVE`.
- **Agency Driver:** Account `ACTIVE`, active `AgencyMembership`, `Agency` is `APPROVED` + `ACTIVE`, `AgencyDriver` is `VERIFIED` + `canPublishJourneys === true`, vehicle belongs to that `agencyId` and is `APPROVED` + `ACTIVE`, and driver has an active `VehicleAssignment` for that vehicle.

## Seat Capacity Accounting & Phase 4 Readiness

Database `CHECK` constraints enforce:

- `totalVehicleCapacity >= 1`
- `publishedSeats >= 1 AND publishedSeats <= totalVehicleCapacity`
- `reservedSeats >= 0 AND availableSeats >= 0`
- `availableSeats = publishedSeats - reservedSeats`

In Phase 4 (Bookings), seat reservation transactions will lock the `JourneyOffer` row (`SELECT ... FOR UPDATE`), increment `reservedSeats`, decrement `availableSeats`, transition `PUBLISHED -> FULL` when `availableSeats == 0`, and invalidate `journeySearchCache`.
