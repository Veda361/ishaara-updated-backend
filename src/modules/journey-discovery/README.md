# Module: `journey-discovery`

## Responsibility

PostGIS-powered geospatial ride discovery returning combined individual and agency journeys.

## Standard Module Layout

- `journey-discovery.routes.ts` — Express route registration and middleware binding
- `journey-discovery.controller.ts` — Request extraction and standardized response formatting
- `journey-discovery.service.ts` — Domain business logic and state transitions
- `journey-discovery.repository.ts` — Prisma / PostGIS data access
- `journey-discovery.schema.ts` — Zod request/response validation schemas
- `journey-discovery.types.ts` — Domain TypeScript contracts
- `journey-discovery.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
