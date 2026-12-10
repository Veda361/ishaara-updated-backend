# Module: `agency-members`

## Responsibility

Agency-scoped membership and role management (AGENCY_OWNER, AGENCY_MANAGER, AGENCY_DRIVER).

## Standard Module Layout

- `agency-members.routes.ts` — Express route registration and middleware binding
- `agency-members.controller.ts` — Request extraction and standardized response formatting
- `agency-members.service.ts` — Domain business logic and state transitions
- `agency-members.repository.ts` — Prisma / PostGIS data access
- `agency-members.schema.ts` — Zod request/response validation schemas
- `agency-members.types.ts` — Domain TypeScript contracts
- `agency-members.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
