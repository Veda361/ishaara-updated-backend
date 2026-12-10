# Module: `settlements`

## Responsibility

Agency and individual driver payout scheduling, settlement rules, and reconciliation.

## Standard Module Layout

- `settlements.routes.ts` — Express route registration and middleware binding
- `settlements.controller.ts` — Request extraction and standardized response formatting
- `settlements.service.ts` — Domain business logic and state transitions
- `settlements.repository.ts` — Prisma / PostGIS data access
- `settlements.schema.ts` — Zod request/response validation schemas
- `settlements.types.ts` — Domain TypeScript contracts
- `settlements.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
