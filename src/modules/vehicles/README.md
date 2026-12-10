# Module: `vehicles`

## Responsibility

Vehicle registration, eligibility rules, capacity, and compliance documentation.

## Standard Module Layout

- `vehicles.routes.ts` — Express route registration and middleware binding
- `vehicles.controller.ts` — Request extraction and standardized response formatting
- `vehicles.service.ts` — Domain business logic and state transitions
- `vehicles.repository.ts` — Prisma / PostGIS data access
- `vehicles.schema.ts` — Zod request/response validation schemas
- `vehicles.types.ts` — Domain TypeScript contracts
- `vehicles.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
