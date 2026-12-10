# Module: `journey-matching`

## Responsibility

Route corridor matching, segment overlap scoring, and fare policy evaluation.

## Standard Module Layout

- `journey-matching.routes.ts` — Express route registration and middleware binding
- `journey-matching.controller.ts` — Request extraction and standardized response formatting
- `journey-matching.service.ts` — Domain business logic and state transitions
- `journey-matching.repository.ts` — Prisma / PostGIS data access
- `journey-matching.schema.ts` — Zod request/response validation schemas
- `journey-matching.types.ts` — Domain TypeScript contracts
- `journey-matching.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
