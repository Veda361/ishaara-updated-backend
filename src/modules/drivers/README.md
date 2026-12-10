# Module: `drivers`

## Responsibility

Individual and agency driver profiles, onboarding state, and platform/agency approval.

## Standard Module Layout

- `drivers.routes.ts` — Express route registration and middleware binding
- `drivers.controller.ts` — Request extraction and standardized response formatting
- `drivers.service.ts` — Domain business logic and state transitions
- `drivers.repository.ts` — Prisma / PostGIS data access
- `drivers.schema.ts` — Zod request/response validation schemas
- `drivers.types.ts` — Domain TypeScript contracts
- `drivers.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
