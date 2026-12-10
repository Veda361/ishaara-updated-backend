# Module: `notifications`

## Responsibility

In-app notification persistence and multi-channel dispatch orchestration (push, SMS, email).

## Standard Module Layout

- `notifications.routes.ts` — Express route registration and middleware binding
- `notifications.controller.ts` — Request extraction and standardized response formatting
- `notifications.service.ts` — Domain business logic and state transitions
- `notifications.repository.ts` — Prisma / PostGIS data access
- `notifications.schema.ts` — Zod request/response validation schemas
- `notifications.types.ts` — Domain TypeScript contracts
- `notifications.test.ts` — Unit and integration tests

> Status: **Foundation placeholder** — routes remain unregistered until Phase 2+ domain implementation.
