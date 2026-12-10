# Module: `messaging`

## Responsibility

Booking-scoped passenger-driver communication and safety-audited message logs.

## Standard Module Layout

- `messaging.routes.ts` — Express route registration and middleware binding
- `messaging.controller.ts` — Request extraction and standardized response formatting
- `messaging.service.ts` — Domain business logic and state transitions
- `messaging.repository.ts` — Prisma / PostGIS data access
- `messaging.schema.ts` — Zod request/response validation schemas
- `messaging.types.ts` — Domain TypeScript contracts
- `messaging.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
