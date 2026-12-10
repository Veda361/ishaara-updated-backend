# Module: `passengers`

## Responsibility

Passenger profiles, emergency contacts, and passenger-specific preferences.

## Standard Module Layout

- `passengers.routes.ts` — Express route registration and middleware binding
- `passengers.controller.ts` — Request extraction and standardized response formatting
- `passengers.service.ts` — Domain business logic and state transitions
- `passengers.repository.ts` — Prisma / PostGIS data access
- `passengers.schema.ts` — Zod request/response validation schemas
- `passengers.types.ts` — Domain TypeScript contracts
- `passengers.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
