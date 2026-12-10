# Module: `sos`

## Responsibility

Emergency SOS incident activation, live location escalation, agency/admin alerts, and resolution.

## Standard Module Layout

- `sos.routes.ts` — Express route registration and middleware binding
- `sos.controller.ts` — Request extraction and standardized response formatting
- `sos.service.ts` — Domain business logic and state transitions
- `sos.repository.ts` — Prisma / PostGIS data access
- `sos.schema.ts` — Zod request/response validation schemas
- `sos.types.ts` — Domain TypeScript contracts
- `sos.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
