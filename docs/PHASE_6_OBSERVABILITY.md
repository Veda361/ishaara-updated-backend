# ISHAARA Backend — Phase 6 Production Observability & Worker Separation

## 1. Health & Metrics Endpoints

- `GET /health` — Public minimal liveness response (`status`, `service`, `version`, `uptimeSeconds`, `timestamp`). No credentials or internal host strings.
- `GET /health/live` — Explicit container liveness probe (`status: 'alive'`).
- `GET /health/ready` — Readiness probe verifying PostgreSQL and Redis connectivity (`503` if any required dependency is down).
- `GET /api/v1/ops/metrics` — Protected by `requireAuth` + `requirePlatformPermission('platform:observability:read')`. Exposes DB pool metrics (`pgPool.totalCount`, `idleCount`, `waitingCount`), Redis health, HTTP request/error counts, avg/p95 latency, active Socket.IO sockets, payment webhook counts, BullMQ queue counts, active worker heartbeats from Redis, and provider configuration summary.
- `GET /api/v1/ops/jobs/failed` — Protected listing of failed BullMQ jobs with `sanitizeSecurityMetadata` applied to job payloads.
- `POST /api/v1/ops/snapshots` & `GET /api/v1/ops/snapshots` — Persists and queries `OperationalMetricSnapshot` rows.

---

## 2. Independent HTTP & Worker Processes + Graceful Shutdown

- Controlled via `PROCESS_ROLE=all | api | worker` (`all` default for single-process deployment; `api` disables worker registration on HTTP nodes; `worker` or `src/worker.ts` runs BullMQ workers, schedulers, and Redis heartbeats cleanly without opening an HTTP port).
- **Worker Heartbeats:** Published every `WORKER_HEARTBEAT_INTERVAL_SECONDS` (default `30s`) to Redis (`ishaara:ops:worker:heartbeat:{pid}`).
- **Graceful Shutdown Sequence:** Clears heartbeat interval -> closes HTTP listener (`httpServer.close`) -> closes Socket.IO & Redis adapter -> closes BullMQ workers (`workerRegistry.close`) -> closes BullMQ queues (`queueRegistry.close`) -> disconnects Redis -> disconnects Prisma & `pgPool`.
- **Docker Compose Split Profile:** `docker/docker-compose.yml` defines a `worker` service (`profiles: ['split']`) executing `npm run dev:worker` alongside `api`.
