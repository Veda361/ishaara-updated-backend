# Test Strategy

ISHAARA uses **Vitest** and **Supertest** with strict isolation from production databases and external provider credentials.

## Test Suites (`src/tests/`)

| Directory                | Scope                                                                                                  | Dependencies                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------ | -------------------------------- |
| `src/tests/unit/`        | Pure unit tests (`env.ts`, Zod validation middleware, HMAC webhook signature utility)                  | None                             |
| `src/tests/integration/` | Express HTTP pipeline (`/health`, `/health/ready`, 404/400 error handling, OpenAPI spec) via Supertest | Injected health stubs / test env |
| `src/tests/security/`    | Auth session enforcement, global RBAC, agency tenant isolation, Socket.IO room authorization           | Injected resolvers/stores        |
| `src/tests/e2e/`         | Reserved for Phase 2+ full workflows against isolated PostGIS + Redis test containers                  | Test DB & Redis                  |

## Running Tests

```bash
npm run test
npm run test:watch
npm run test:coverage
```

Tests always execute with `NODE_ENV=test` configured in `src/tests/setup.ts`.
