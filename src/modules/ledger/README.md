# Module: `ledger`

## Responsibility

Double-entry financial ledger accounts and immutable ledger entries for platform, drivers, and agencies.

## Standard Module Layout

- `ledger.routes.ts` — Express route registration and middleware binding
- `ledger.controller.ts` — Request extraction and standardized response formatting
- `ledger.service.ts` — Domain business logic and state transitions
- `ledger.repository.ts` — Prisma / PostGIS data access
- `ledger.schema.ts` — Zod request/response validation schemas
- `ledger.types.ts` — Domain TypeScript contracts
- `ledger.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
