# Module: `driver-invitations`

## Responsibility

Phone-based agency driver invitation issuance, acceptance, expiration, and revocation.

## Standard Module Layout

- `driver-invitations.routes.ts` — Express route registration and middleware binding
- `driver-invitations.controller.ts` — Request extraction and standardized response formatting
- `driver-invitations.service.ts` — Domain business logic and state transitions
- `driver-invitations.repository.ts` — Prisma / PostGIS data access
- `driver-invitations.schema.ts` — Zod request/response validation schemas
- `driver-invitations.types.ts` — Domain TypeScript contracts
- `driver-invitations.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
