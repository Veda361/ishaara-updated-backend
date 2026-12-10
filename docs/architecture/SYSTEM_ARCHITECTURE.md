# System Architecture

## Architectural Style

ISHAARA uses a **Modular Monolith** built on Node.js 24 LTS, Express 5, TypeScript, PostgreSQL + PostGIS, Redis, Socket.IO, and BullMQ.

Why a Modular Monolith:

- **Single Transactional Boundary:** Seat reservations, bookings, payments, and double-entry ledger entries require ACID database transactions across domain boundaries.
- **Unified Identity & Authorization:** Passenger App, Driver App, and Agency Owner Dashboard share one authentication system (Better Auth) and unified role/agency context enforcement.
- **Clean Extraction Path:** Domain modules under `src/modules/` enforce strict directory and contract boundaries so high-load subsystems (such as live GPS tracking or matching) can be scaled independently later without premature microservice overhead.

## High-Level Application Architecture

```mermaid
flowchart TB
    subgraph Clients["Client Applications"]
        PA["Passenger App"]
        DA["Driver App (Individual & Agency)"]
        AD["Agency Owner Dashboard"]
    end

    subgraph Edge["API & Realtime Gateway (Express 5 + Socket.IO)"]
        SEC["Helmet / CORS / Rate Limit / Request ID"]
        AUTH["Better Auth (/api/v1/auth/* + Phone OTP)"]
        API["REST API (/api/v1/*) + Zod Validation"]
        WS["Socket.IO Server + Room Authz"]
    end

    subgraph Core["Modular Monolith Domain Layer"]
        MOD["23 Domain Modules (Routes -> Controllers -> Services -> Repositories)"]
        PROV["Provider Abstractions (SMS, Email, Maps, Payments, DigiLocker, Storage)"]
    end

    subgraph Infra["Stateful Infrastructure"]
        PG["PostgreSQL 17 + PostGIS (Authoritative Store)"]
        RD["Redis 7 (Cache, Presence, Rate Limits, Socket Adapter)"]
        BQ["BullMQ Queues & Workers"]
    end

    PA & DA & AD --> SEC
    SEC --> AUTH
    SEC --> API
    PA & DA & AD --> WS

    AUTH --> PG
    API --> MOD
    WS <--> RD
    MOD --> PG
    MOD --> RD
    MOD --> BQ
    MOD --> PROV
    BQ <--> RD
    BQ --> PROV
```

## Request & Dependency Layering

1. **Ingress Layer (`src/app.ts`, `src/middleware/`)** — Assigns `X-Request-Id`, logs HTTP requests via Pino, enforces Helmet, CORS allowlist, rate limits, and routes `/api/v1/auth/*` directly to Better Auth before body parsing.
2. **Auth & Context Layer (`src/auth/`, `src/middleware/`)** — Verifies Better Auth sessions, validates global role (`PASSENGER`, `INDIVIDUAL_DRIVER`), and loads tenant-isolated `AgencyMembership` context when accessing agency resources.
3. **Domain Module Layer (`src/modules/`)** — Each business capability owns its routes, controller, service, repository, Zod schemas, types, and tests. Controllers never contain business logic.
4. **Async & Realtime Layer (`src/jobs/`, `src/realtime/`)** — Slow external operations (SMS, email, verification, settlements) execute in BullMQ workers; real-time state updates broadcast through authenticated, authorized Socket.IO rooms backed by Redis.
5. **Infrastructure Layer (`src/config/`)** — Manages PostgreSQL (`pg` + Prisma 7), Redis (`ioredis`), and graceful shutdown sequencing.

