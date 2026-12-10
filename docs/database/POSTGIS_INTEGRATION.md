# PostGIS Integration Guide

ISHAARA is a destination-based ride-sharing platform where passengers search for rides matching both pickup and destination corridors. Standard latitude/longitude bounding-box math in ORM filters is insufficient for accurate spherical distance and route corridor queries.

## Why PostGIS + Prisma Hybrid Access

Prisma ORM enables the PostgreSQL `postgis` extension in `prisma/schema.prisma`, but Prisma does not natively type or query `geography(Point, 4326)` / `geography(LineString, 4326)` columns or `GIST` spatial indexes directly via generated model delegates.

Therefore, ISHAARA adopts a **documented hybrid pattern**:

1. **Custom SQL Migrations:** Spatial columns and `GIST` indexes are added via custom Prisma SQL migrations (`npx prisma migrate dev --create-only`, then editing `migration.sql`).
2. **Parameterized Raw Queries:** Geospatial queries execute through `prisma.$queryRaw` (tagged template literals, SQL-injection safe) or `pgPool` prepared statements inside repository files (`*.repository.ts`).

## Planned Spatial Columns & Indexes (Phase 2)

```sql
-- Example custom migration additions for future JourneyOffer / JourneyStop / SOSIncident tables
ALTER TABLE journey_offers
  ADD COLUMN origin_geog geography(Point, 4326) NOT NULL,
  ADD COLUMN destination_geog geography(Point, 4326) NOT NULL,
  ADD COLUMN route_geog geography(LineString, 4326);

CREATE INDEX idx_journey_offers_origin_gist ON journey_offers USING GIST (origin_geog);
CREATE INDEX idx_journey_offers_dest_gist ON journey_offers USING GIST (destination_geog);
CREATE INDEX idx_journey_offers_route_gist ON journey_offers USING GIST (route_geog);
```

## Example Corridor Discovery Query

```sql
SELECT id, available_seats, base_fare_minor
FROM journey_offers
WHERE status = 'PUBLISHED'
  AND available_seats >= $1
  AND ST_DWithin(origin_geog, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4)
  AND ST_DWithin(destination_geog, ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography, $7);
```

> Always validate coordinates with Zod (`coordinatesSchema`: latitude `-90..90`, longitude `-180..180`) before passing parameters to `$queryRaw`. Never interpolate unvalidated strings into `$queryRawUnsafe`.

