# Module: `users`

## Responsibility

Core user identity and account preferences extending Better Auth user records.

## Standard Module Layout

- `users.routes.ts` — Express route registration and middleware binding
- `users.controller.ts` — Request extraction and standardized response formatting
- `users.service.ts` — Domain business logic and state transitions
- `users.repository.ts` — Prisma / PostGIS data access
- `users.schema.ts` — Zod request/response validation schemas
- `users.types.ts` — Domain TypeScript contracts
- `users.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
