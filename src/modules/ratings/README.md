# Module: `ratings`

## Responsibility

Post-journey bilateral ratings and feedback aggregation for passengers and drivers.

## Standard Module Layout

- `ratings.routes.ts` — Express route registration and middleware binding
- `ratings.controller.ts` — Request extraction and standardized response formatting
- `ratings.service.ts` — Domain business logic and state transitions
- `ratings.repository.ts` — Prisma / PostGIS data access
- `ratings.schema.ts` — Zod request/response validation schemas
- `ratings.types.ts` — Domain TypeScript contracts
- `ratings.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
