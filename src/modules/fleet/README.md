# Module: `fleet`

## Responsibility

Agency fleet inventory and vehicle-to-driver assignment lifecycle.

## Standard Module Layout

- `fleet.routes.ts` — Express route registration and middleware binding
- `fleet.controller.ts` — Request extraction and standardized response formatting
- `fleet.service.ts` — Domain business logic and state transitions
- `fleet.repository.ts` — Prisma / PostGIS data access
- `fleet.schema.ts` — Zod request/response validation schemas
- `fleet.types.ts` — Domain TypeScript contracts
- `fleet.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
