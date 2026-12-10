# ISHAARA Phase 5 — Real-Time GPS Tracking & Approximate ETA Architecture

## Overview

`src/modules/tracking/` provides authenticated driver GPS ingestion, movement/freshness anti-spoofing validation, ephemeral Redis live state, throttled PostgreSQL history storage with configurable retention cleanup, and approximate route-progress ETA calculation via `MapsProvider`.

## Data Flow

```mermaid
sequenceDiagram
    participant Driver as Driver App
    participant API as Express (/tracking/location)
    participant Redis as Redis (latest + throttle + ETA cache)
    participant PG as PostgreSQL (JourneyTrackingSession + DriverLocationHistory)
    participant IO as Socket.IO Redis Adapter

    Driver->>API: POST /api/v1/tracking/location (JWT/Session + coords)
    API->>API: Validate schema, freshness (TRACKING_MAX_STALE_SECONDS), speed jump <= 220 km/h
    API->>PG: Verify DriverProfile owns eligible JourneyOffer
    API->>Redis: Check cached previous location & 60s ETA cache
    API->>PG: Upsert JourneyTrackingSession (+ throttled DriverLocationHistory)
    API->>Redis: SET ishaara:tracking:latest:{journeyId} EX TRACKING_REDIS_TTL_SECONDS
    API->>IO: Emit driver.location.updated.v1 to journey:{id}, driver:{id}, agency:{id}
```

## Storage & Retention Boundaries

- **Redis Ephemeral Live State (`ishaara:tracking:latest:{journeyId}`):** TTL `TRACKING_REDIS_TTL_SECONDS` (default `600s`).
- **PostgreSQL History Throttling:** `DriverLocationHistory` persists points only once per `TRACKING_PERSIST_INTERVAL_SECONDS` (default `15s`) to keep database writes bounded.
- **Retention Cleanup (`src/jobs/workers/phase5-workers.ts`):** Hourly BullMQ scheduler (`tracking-retention-cleanup`) purges expired `driver_location_history` and `journey_tracking_sessions` past `TRACKING_HISTORY_RETENTION_DAYS` (default `7` days).

## Anti-Spoofing & Access Control

- Null Island `(0,0)`, coordinates outside valid WGS-84 bounds, `accuracyMeters > 2000m`, future timestamps (>60s), stale pings (`> TRACKING_MAX_STALE_SECONDS`), out-of-order timestamps, and implausible ground jumps (`> 220 km/h` over distances `> 500m`) are rejected cleanly.
- `driverProfileId` and `agencyId` are always derived from server-side session + database ownership; client-supplied identifiers are ignored.
- Tracking reads (`GET /tracking/journeys/:journeyId` and `/history`) are restricted strictly to the journey's driver, active agency admins (`AGENCY_OWNER` / `AGENCY_MANAGER`), or passengers holding eligible (`ACCEPTED`, `CONFIRMED`, `COMPLETED`) bookings.

## Approximate ETA Contract

`TrackingEtaService` reuses the single `MapsProvider` (`createMapsProvider()`) with a 60s spatial-bucket Redis cache. If `MapsProvider` is `'disabled'` or unreachable, distance along persisted `JourneyOffer.routeGeoJson` (`LineString`) is used ONLY when route geometry exists; if neither exists, `approximateEta` is returned as `null` rather than fabricated. All ETAs carry `isApproximate: true`.
