# Geospatial Architecture (PostGIS SRID 4326)

## Spatial Storage & Indexes

`journey_offers` stores both scalar coordinates (`Float`) and authoritative PostGIS `geography` columns (SRID 4326):

- `originGeog` (`geography(Point, 4326)`) — indexed via `idx_journey_offers_origin_gist` (`GIST`)
- `destinationGeog` (`geography(Point, 4326)`) — indexed via `idx_journey_offers_destination_gist` (`GIST`)
- `routeGeog` (`geography(LineString, 4326)`) — indexed via `idx_journey_offers_route_gist` (`GIST`)

Geometries are written transactionally alongside Prisma writes using parameterized `ST_SetSRID(ST_MakePoint(...), 4326)::geography` and `ST_GeomFromGeoJSON(...)::geography`.

## Spatial Query Design & EXPLAIN ANALYZE

- Constant bounding predicates `ST_DWithin("routeGeog", point, maxDetourMeters)` allow PostgreSQL to use `idx_journey_offers_route_gist` (`Index Scan using idx_journey_offers_route_gist`, verified at `0.300 ms` on Docker PostGIS `17-3.5`).
- Exact per-journey detour limits (`LEAST(passengerMax, maxDetourMeters + flexibilityMeters)`) and directional ordering (`ST_LineLocatePoint(route, pickup) < ST_LineLocatePoint(route, dropoff)`) execute inside the `spatial_candidates` CTE.
- Never relies solely on straight-line distance: all PostGIS corridor candidates are subsequently evaluated for road-route detour via `MapsProvider`.

## Migration Rollback Considerations

Migration `20261210150000_phase3_journey_offers_postgis` is strictly additive (`CREATE TYPE`, `CREATE TABLE "journey_offers"`, `CREATE INDEX`, `ADD CONSTRAINT`). Rolling back requires dropping `"journey_offers"` and the two enums (`JourneyStatus`, `JourneyProviderType`) only when no Phase 4+ foreign keys reference `"journey_offers"`.
