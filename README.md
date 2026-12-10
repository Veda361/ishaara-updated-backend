# ISHAARA Backend

Centralized **Modular Monolith** backend powering the ISHAARA destination-based ride-sharing and transportation platform across three client applications:

1. **Passenger Application** — ride discovery, fare comparison, seat booking, payments, live driver tracking, and SOS.
2. **Driver Application** — unified app supporting both **Individual Drivers** and **Agency-Managed Drivers**.
3. **Agency Owner Dashboard** — fleet management, driver invitations/approvals, vehicle assignments, fare/sharing policies, bookings, settlements, and SOS monitoring.

> **Project Phase:** Initialization & Infrastructure Foundation (`0.1.0`). Domain business endpoints remain unregistered until Phase 2+.

---

## Technology Stack

| Layer                  | Technology                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------- |
| Runtime & Language     | Node.js 24 LTS, TypeScript 5.9 (strict ESM / `NodeNext`)                                      |
| HTTP Framework         | Express.js 5                                                                                  |
| Authentication         | Better Auth (`phoneNumber` OTP plugin, Express 5 integration)                                 |
| Primary Database       | PostgreSQL 17 + Prisma 7 (`@prisma/adapter-pg`) + PostGIS                                     |
| Caching & Realtime Bus | Redis (`ioredis`)                                                                             |
| Realtime Transport     | Socket.IO + `@socket.io/redis-adapter`                                                        |
| Background Jobs        | BullMQ + Redis                                                                                |
| Validation & OpenAPI   | Zod v4 + `@asteasolutions/zod-to-openapi` + Swagger UI                                        |
| Security               | Helmet, strict CORS allowlist, `express-rate-limit` (Redis-backed), HMAC webhook verification |
| Logging                | Pino + `pino-http` with `X-Request-Id` correlation & secret redaction                         |
| Testing                | Vitest + Supertest                                                                            |
| Tooling                | ESLint (`typescript-eslint` strictTypeChecked), Prettier, Docker & Docker Compose             |

---

## Project Structure

```text
.
├── src/
│   ├── app.ts              # Express app, security middleware, Better Auth mount, health & OpenAPI
│   ├── server.ts           # HTTP server, Socket.IO, Redis/DB/BullMQ lifecycle & graceful shutdown
│   ├── index.ts            # Application entry point
│   ├── config/             # Zod env validation, DB/Redis/Auth/Socket/Storage/Provider configuration
│   ├── auth/               # Better Auth setup, Express handler, session service, OTP & permissions
│   ├── modules/            # 23 modular-monolith business domain boundaries
│   ├── realtime/           # Socket.IO server, handshake auth, fail-closed room authorization, events
│   ├── jobs/               # BullMQ queue registry, worker factory, schedulers
│   ├── providers/          # External provider interfaces (SMS, email, payments, maps, DigiLocker, S3)
│   ├── middleware/         # Request context, auth, RBAC, agency isolation, Zod validation, error handler
│   ├── shared/             # AppError hierarchy, response helpers, constants, schemas, OpenAPI registry
│   └── tests/              # Unit, integration, security, and E2E test suites
├── prisma/
│   ├── schema.prisma       # Minimal verified foundation models + PostGIS extension
│   ├── migrations/         # Prisma & custom PostGIS SQL migrations
│   └── seed/               # Non-destructive seed entry point
├── docker/
│   ├── Dockerfile          # Local development container
│   └── docker-compose.yml  # PostGIS, Redis, optional dev API & Redis Commander
├── docs/                   # Architecture, database, API, realtime, security, deployment & test docs
├── .vscode/                # Recommended extensions & workspace formatting/lint settings
├── Dockerfile              # Multi-stage production container
├── prisma.config.ts        # Prisma 7 CLI configuration
└── .env.example            # Documented environment variable template
```

---

## Prerequisites

- **Node.js** `>=24.0.0 <25.0.0` (Node 24 LTS)
- **npm** `>=11.0.0`
- **Docker** & **Docker Compose** (for local PostgreSQL+PostGIS and Redis containers)
- **PostgreSQL 17+ with PostGIS** and **Redis 7+** (if running outside Docker)

---

## Installation & Environment Setup

1. Install dependencies:

```bash
npm install
```

2. Create your local `.env` from `.env.example`:

```bash
cp .env.example .env
```

3. Update `BETTER_AUTH_SECRET` in `.env` with a strong random secret (at least 32 characters):

```bash
openssl rand -hex 32
```

4. Generate the Prisma client:

```bash
npm run db:generate
```

---

## Infrastructure Setup (Docker)

Start PostgreSQL (with PostGIS) and Redis locally:

```bash
npm run docker:up
```

Optional: start with the containerized development API (`app` profile) and Redis Commander (`tools` profile):

```bash
npm run docker:up:full
```

Inspect logs or stop services:

```bash
npm run docker:logs
npm run docker:down
```

---

## Database & Redis Setup

Once PostgreSQL (PostGIS) is running and `.env` is configured:

```bash
npm run db:generate
npm run db:migrate:dev
```

Open Prisma Studio for local inspection:

```bash
npm run db:studio
```

> Never run `migrate dev` against a production database. Production deployments must use `npm run db:migrate:deploy`.

---

## Running, Testing, Linting & Building

| Command                | Purpose                                               |
| ---------------------- | ----------------------------------------------------- |
| `npm run dev`          | Start development server with `tsx watch`             |
| `npm run typecheck`    | Run strict TypeScript type checking (`tsc --noEmit`)  |
| `npm run lint`         | Run ESLint across the codebase                        |
| `npm run lint:fix`     | Auto-fix lint issues                                  |
| `npm run format`       | Format files with Prettier                            |
| `npm run format:check` | Verify formatting                                     |
| `npm run test`         | Run Vitest test suite once                            |
| `npm run test:watch`   | Run Vitest in watch mode                              |
| `npm run build`        | Compile production JS build into `dist/`              |
| `npm run start`        | Run compiled production server (`node dist/index.js`) |

---

## API Verification Endpoints

When the server is running on port `4000`:

- **Liveness:** `GET http://localhost:4000/health`
- **Readiness (DB + Redis):** `GET http://localhost:4000/health/ready`
- **OpenAPI JSON:** `GET http://localhost:4000/api/v1/openapi.json`
- **Swagger UI:** `GET http://localhost:4000/api/v1/docs`

---

## Documentation Index

- [System Architecture](docs/architecture/SYSTEM_ARCHITECTURE.md)
- [Business Workflows](docs/architecture/BUSINESS_WORKFLOWS.md)
- [Role & Permission Model](docs/architecture/ROLE_AND_PERMISSION_MODEL.md)
- [Database Architecture](docs/database/DATABASE_ARCHITECTURE.md)
- [PostGIS Integration](docs/database/POSTGIS_INTEGRATION.md)
- [API Standards](docs/api/API_STANDARDS.md)
- [API Reference](docs/api/API_REFERENCE.md)
- [Realtime Architecture](docs/realtime/REALTIME_ARCHITECTURE.md)
- [Security Baseline](docs/security/SECURITY_BASELINE.md)
- [Provider Integrations](docs/integrations/PROVIDERS.md)
- [Background Jobs](docs/workflows/BACKGROUND_JOBS.md)
- [Local Development Guide](docs/deployment/LOCAL_DEVELOPMENT.md)
- [Production Deployment Guide](docs/deployment/PRODUCTION_DEPLOYMENT.md)
- [Test Strategy](docs/testing/TEST_STRATEGY.md)
- [Implementation Roadmap](docs/ROADMAP.md)
- [Foundation Completion Report](docs/FOUNDATION_COMPLETION_REPORT.md)
