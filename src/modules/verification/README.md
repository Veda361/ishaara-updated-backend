# Module: `verification`

## Responsibility

Driving licence, vehicle RC, and identity verification workflows via DigiLocker and manual review.

## Standard Module Layout

- `verification.routes.ts` — Express route registration and middleware binding
- `verification.controller.ts` — Request extraction and standardized response formatting
- `verification.service.ts` — Domain business logic and state transitions
- `verification.repository.ts` — Prisma / PostGIS data access
- `verification.schema.ts` — Zod request/response validation schemas
- `verification.types.ts` — Domain TypeScript contracts
- `verification.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
