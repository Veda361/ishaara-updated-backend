# Module: `tracking`

## Responsibility

Live driver GPS ingestion into Redis short-lived state and Socket.IO room broadcasting.

## Standard Module Layout

- `tracking.routes.ts` — Express route registration and middleware binding
- `tracking.controller.ts` — Request extraction and standardized response formatting
- `tracking.service.ts` — Domain business logic and state transitions
- `tracking.repository.ts` — Prisma / PostGIS data access
- `tracking.schema.ts` — Zod request/response validation schemas
- `tracking.types.ts` — Domain TypeScript contracts
- `tracking.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
