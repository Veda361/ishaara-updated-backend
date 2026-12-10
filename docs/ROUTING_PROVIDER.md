# Routing Provider Abstraction (`src/providers/maps/`)

## Interface Contract (`MapsProvider`)

- `calculateRoute(origin, destination, waypoints?)` -> returns `{ providerName, isMock, distanceMeters, durationSeconds, geometry: GeoJsonLineString, encodedPolyline?, alternatives? }`
- `calculatePickupAndDropoffDetour(input)` -> returns `{ additionalDistanceMeters, additionalDurationSeconds, totalDetourRouteDistanceMeters, totalDetourRouteDurationSeconds, ... }`

## Supported Modes (`MAPS_PROVIDER`)

| Mode       | Environment              | Behavior                                                                                                                            |
| ---------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `disabled` | Any (Production default) | Fails safely with `503 ROUTING_UNAVAILABLE`; never fabricates routes                                                                |
| `mock-dev` | Development & Test only  | Blocked at startup and runtime in `NODE_ENV=production`; generates deterministic multi-vertex LineString estimates (`isMock: true`) |
| `google`   | Production / Staging     | Calls Google Routes API `v2:computeRoutes` with `MAPS_API_KEY`, `MAPS_TIMEOUT_MS`, bounded retries, and polyline decoding           |
| `mapbox`   | Production / Staging     | Calls Mapbox Directions `v5/mapbox/driving` with `MAPS_API_KEY`, `MAPS_TIMEOUT_MS`, bounded retries, and GeoJSON validation         |

All external responses are validated with Zod (`googleRoutesResponseSchema`, `mapboxDirectionsResponseSchema`, `validateGeoJsonLineString`).
