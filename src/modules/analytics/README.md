# Module: `analytics`

## Responsibility

Read-optimized operational metrics for agency dashboards and platform monitoring.

## Standard Module Layout

- `analytics.routes.ts` — Express route registration and middleware binding
- `analytics.controller.ts` — Request extraction and standardized response formatting
- `analytics.service.ts` — Domain business logic and state transitions
- `analytics.repository.ts` — Prisma / PostGIS data access
- `analytics.schema.ts` — Zod request/response validation schemas
- `analytics.types.ts` — Domain TypeScript contracts
- `analytics.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
