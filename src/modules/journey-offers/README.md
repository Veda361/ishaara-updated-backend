# Module: `journey-offers`

## Responsibility

Driver-published planned journeys, intermediate stops, seat availability, and fare configuration.

## Standard Module Layout

- `journey-offers.routes.ts` — Express route registration and middleware binding
- `journey-offers.controller.ts` — Request extraction and standardized response formatting
- `journey-offers.service.ts` — Domain business logic and state transitions
- `journey-offers.repository.ts` — Prisma / PostGIS data access
- `journey-offers.schema.ts` — Zod request/response validation schemas
- `journey-offers.types.ts` — Domain TypeScript contracts
- `journey-offers.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
