# Unified Journey Discovery Engine

## Discovery Pipeline (`src/modules/journey-discovery/`)

`POST /api/v1/journeys/search` executes one unified pipeline across both Individual and Agency `JourneyOffer` rows:

1. **Input Validation & Rate Limiting:** Validates pickup/destination coordinates, minimum 100m trip span, departure time window, passenger count, detour bounds, and vehicle/fare filters via Zod; enforces 30 req/min rate limit (`createSearchRateLimiter`).
2. **Versioned Redis Search Cache:** Checks `ishaara:journey:search:v{version}:{fingerprint}` (30s TTL). Any publish, update, cancellation, or expiration increments `ishaara:journey:search:version` in $O(1)$.
3. **PostGIS Spatial & Eligibility Filtering:** Executes parameterized `$queryRaw` in PostgreSQL filtering `PUBLISHED`, non-expired journeys with `availableSeats >= passengerCount`, live driver/agency/vehicle operational eligibility, `ST_DWithin` corridor bounds, and forward-direction `ST_LineLocatePoint(pickup) < ST_LineLocatePoint(dropoff)`.
4. **Road-Route Detour Calculation:** Calls `MapsProvider.calculatePickupAndDropoffDetour` (bounded to at most 25 spatial candidates per search, cached 5 minutes per route+corridor tuple). Fails safely with `503 ROUTING_UNAVAILABLE` if `MAPS_PROVIDER=disabled`.
5. **Explainable Matching & Pagination:** Classifies compatibility tier, computes deterministic ranking score, excludes `POOR_ROUTE_MATCH`, and returns paginated results.
