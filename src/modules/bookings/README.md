# Module: `bookings`

## Responsibility

Passenger booking requests, driver/agency acceptance, seat reservation locking, and lifecycle states.

## Standard Module Layout

- `bookings.routes.ts` — Express route registration and middleware binding
- `bookings.controller.ts` — Request extraction and standardized response formatting
- `bookings.service.ts` — Domain business logic and state transitions
- `bookings.repository.ts` — Prisma / PostGIS data access
- `bookings.schema.ts` — Zod request/response validation schemas
- `bookings.types.ts` — Domain TypeScript contracts
- `bookings.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
