# Module: `support`

## Responsibility

Customer support tickets, dispute workflows, and operational escalation.

## Standard Module Layout

- `support.routes.ts` — Express route registration and middleware binding
- `support.controller.ts` — Request extraction and standardized response formatting
- `support.service.ts` — Domain business logic and state transitions
- `support.repository.ts` — Prisma / PostGIS data access
- `support.schema.ts` — Zod request/response validation schemas
- `support.types.ts` — Domain TypeScript contracts
- `support.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
