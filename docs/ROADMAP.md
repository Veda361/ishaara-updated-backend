# ISHAARA Backend Roadmap

## Phase 1 — Workspace Initialization & Infrastructure Foundation (Current)

- Modular monolith architecture, TypeScript strict setup, ESLint, Prettier, Vitest
- PostgreSQL + Prisma 7 + PostGIS schema foundation
- Redis (`ioredis`), Socket.IO + Redis adapter, BullMQ queue/worker registries
- Better Auth + Phone OTP provider abstraction
- Express 5 security baseline, health/readiness probes, OpenAPI 3.1 + Swagger UI
- Docker & Docker Compose local environment

## Phase 2 — Core Identity, Onboarding, Fleet & Journey Discovery

- User profile & passenger/driver onboarding modules (`users`, `passengers`, `drivers`, `verification`)
- Agency management, driver invitations, vehicle & fleet assignment (`agencies`, `agency-members`, `driver-invitations`, `vehicles`, `fleet`)
- Custom PostGIS SQL migrations + `journey-offers`, `journey-discovery`, `journey-matching`

## Phase 3 — Bookings, Payments, Ledger & Realtime Tracking

- Transactional seat reservation & booking lifecycle (`bookings`)
- Payment provider adapters, webhook processing, double-entry ledger, and settlements (`payments`, `ledger`, `settlements`)
- Live GPS tracking, notifications, messaging, and SOS incident escalation (`tracking`, `notifications`, `messaging`, `sos`)

## Phase 4 — Ratings, Support, Analytics & Hardening

- Bilateral ratings, support ticketing, and agency/platform analytics (`ratings`, `support`, `analytics`)
- Full E2E test suite against PostGIS/Redis containers and load testing

