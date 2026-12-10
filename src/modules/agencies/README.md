# Module: `agencies`

## Responsibility

Transportation agency registration, profile management, and operational settings.

## Standard Module Layout

- `agencies.routes.ts` — Express route registration and middleware binding
- `agencies.controller.ts` — Request extraction and standardized response formatting
- `agencies.service.ts` — Domain business logic and state transitions
- `agencies.repository.ts` — Prisma / PostGIS data access
- `agencies.schema.ts` — Zod request/response validation schemas
- `agencies.types.ts` — Domain TypeScript contracts
- `agencies.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
