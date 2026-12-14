# ISHAARA Backend — Isolated Test Infrastructure Setup

## 1. Environment Topology

Host PostgreSQL 16 occupies `127.0.0.1:5432` without the PostGIS extension installed (`postgresql-16-postgis-3` not present). To avoid port collisions, dev-volume mutation, or touching `.env` (Neon PostgreSQL), an isolated Docker PostGIS container runs on `127.0.0.1:5433`:

| Component             | Configuration                                                                                                                                                 | Isolation Guarantee                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL + PostGIS  | Docker service `postgres-test` (`postgis/postgis:17-3.5`), container `ishaara-postgres-test`, port `127.0.0.1:5433:5432`, volume `ishaara_test_postgres_data` | Isolated Docker network and volume; never shares host `5432` or `docker/docker-compose.yml` `postgres` volume; never reads `.env` |
| Database / User       | Database `ishaara_test`, test-only user `ishaara_test`, password `ishaara_test_password_local`                                                                | Test-only credentials outside `.env`                                                                                              |
| Redis                 | Local Redis `redis://localhost:6379/1` (DB index `1`)                                                                                                         | Segregated from Redis DB `0`; verified via `PING` -> `PONG`                                                                       |
| Environment overrides | `.env.test.example` (tracked), `.env.test.local` (gitignored)                                                                                                 | Vitest setup (`src/tests/setup.ts`) reads `.env.test.local` and never loads `.env`                                                |

## 2. Database Provisioning & Migration Commands

Defined in `docker/docker-compose.test.yml` and `package.json`:

```bash
# 1. Start isolated PostgreSQL + PostGIS test container and wait for healthcheck
npm run db:test:up
# Equivalent: docker compose -f docker/docker-compose.test.yml up -d --wait

# 2. Verify PostgreSQL identity and PostGIS extension
docker exec ishaara-postgres-test psql -U ishaara_test -d ishaara_test -c "SELECT current_database(), current_user, PostGIS_Full_Version();"

# 3. Verify Redis DB 1 connectivity
redis-cli -h localhost -p 6379 -n 1 ping

# 4. Apply all Prisma migrations specifically to ishaara_test
npm run db:test:migrate
```

Verified migration history applied to `ishaara_test` (`127.0.0.1:5433`):

1. `20261210000000_init_foundation`
2. `20261210120000_phase2_identity_agency_verification_vehicles`
3. `20261210150000_phase3_journey_offers_postgis`
4. `20261210180000_phase4_bookings_reservations_payments_ledger`
5. `20261210210000_phase5_realtime_tracking_messaging_sos_ratings_support`
6. `20261210230000_phase6_admin_finance_security_analytics_observability`

Verified PostGIS extension version:

- `POSTGIS="3.5.2 dea6d0a" [EXTENSION] PGSQL="170"`

## 3. Vitest Safety & Environment Isolation Guard (`src/tests/setup.ts`)

`src/tests/setup.ts` runs before every test file (`vitest.config.ts` `setupFiles`):

1. Loads `.env.test.local` via `dotenv.parse` if present — never loads `.env`.
2. Unconditionally overwrites `process.env['DATABASE_URL']` and `process.env['DATABASE_URL_UNPOOLED']` (using `=` instead of `??=`) from `TEST_DATABASE_URL` / `.env.test.local`, defaulting to `postgresql://ishaara_test:ishaara_test_password_local@127.0.0.1:5433/ishaara_test?schema=public`.
3. Validates both URLs via `assertSafeTestDatabaseUrl(connectionString)`:
   - Allowed hostnames only: `localhost`, `127.0.0.1`, `::1`, `postgres-test`.
   - Required database name suffix: `_test`.
   - Throws immediately on remote hosts (such as Neon) or non-test database names.
4. Forces `NODE_ENV=test`, `REDIS_URL=TEST_REDIS_URL || redis://localhost:6379/1`, and non-production provider test defaults (`SMS_PROVIDER=console-dev`, `MAPS_PROVIDER=mock-dev`, `PAYMENT_PROVIDER=mock-dev`, `STORAGE_PROVIDER=disabled`, `EMAIL_PROVIDER=disabled`, `DOCUMENT_VERIFICATION_PROVIDER=disabled`).

## 4. Test Execution Scripts

- Default suite (mocked unit, HTTP workflow, and security suites; skips real-DB suites):
  ```bash
  npm test
  ```
- Full suite including all PostgreSQL/PostGIS/Redis integration suites:
  ```bash
  npm run test:postgres
  # Equivalent: RUN_POSTGIS_TESTS=true npm test
  ```
- Tear down test container when finished:
  ```bash
  npm run db:test:down
  ```
