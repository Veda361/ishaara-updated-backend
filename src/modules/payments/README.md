# Module: `payments`

## Responsibility

Payment order creation, webhook verification, captures, and idempotent payment state tracking.

## Standard Module Layout

- `payments.routes.ts` — Express route registration and middleware binding
- `payments.controller.ts` — Request extraction and standardized response formatting
- `payments.service.ts` — Domain business logic and state transitions
- `payments.repository.ts` — Prisma / PostGIS data access
- `payments.schema.ts` — Zod request/response validation schemas
- `payments.types.ts` — Domain TypeScript contracts
- `payments.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
