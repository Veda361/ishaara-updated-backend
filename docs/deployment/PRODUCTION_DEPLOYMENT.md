# Production Deployment Guide

## Container Build

Build the multi-stage production image using the root `Dockerfile`:

```bash
docker build -t ishaara-backend:0.1.0 .
```

The production image runs as non-root user `node`, exposes port `4000`, and includes a `HEALTHCHECK` calling `GET /health`.

## Mandatory Production Environment Checks

Startup validation (`src/config/env.ts`) enforces:

- `NODE_ENV=production`
- Strong `BETTER_AUTH_SECRET` (>= 32 chars, placeholder rejected)
- `SMS_PROVIDER` cannot be `console-dev`
- `CORS_ALLOWED_ORIGINS` cannot contain `*`
- Required API keys/secrets must be present for any enabled external provider

## Database Migrations

Run migrations explicitly as a release step before rolling out new application replicas:

```bash
npm run db:migrate:deploy
```

Never run `prisma migrate dev` or destructive database resets against production.

## Probes & Graceful Shutdown

- **Liveness probe:** `GET /health`
- **Readiness probe:** `GET /health/ready` (verifies PostgreSQL and Redis)
- On `SIGTERM`, the server closes HTTP connections, Socket.IO, BullMQ workers/queues, Redis, and PostgreSQL with a 15-second safety timeout.

