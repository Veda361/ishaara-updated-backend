# ISHAARA — Google Maps Platform Integration Audit

**Date:** 2026-12-16  
**Scope:** Full workspace (`ishara-updated-backend`, `ishara-web-next`, `agency-dashboard`, `platform-admin`, `packages/shared-types`, `packages/api-client`)  
**Status:** Stage 1 Audit Complete

---

## 1. Executive Summary

ISHAARA already has a PostgreSQL + PostGIS geospatial engine and an external routing abstraction (`MapsProvider` / `GoogleMapsProvider`) in `ishara-updated-backend`, including `Routes API` (`routes.googleapis.com/directions/v2:computeRoutes`), polyline decoding, GeoJSON LineString validation, PostGIS spatial corridor search (`ST_DWithin` / `ST_Distance`), and Socket.IO realtime driver location streaming (`driver.location.updated.v1`).

However, **frontend map rendering, Places API (New) autocomplete, Geocoding/Reverse Geocoding, live Google Maps visualization across Passenger & Driver workflows, and split browser/server API key management are missing**. Currently, all frontend map widgets in `ishara-web-next` are static `<svg>` placeholders and passenger/driver search/trip forms rely on static `CAMPUS_STOPS` lists or free-text inputs.

---

## 2. Existing Implementation Inventory

### 2.1 Backend (`ishara-updated-backend`)

| Component              | File Path                                                                                          | Current Behavior                                                                                                                                                                                                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environment Config     | `src/config/env.ts`                                                                                | Defines `MAPS_PROVIDER` (`disabled \| mock-dev \| google \| mapbox`), `MAPS_API_KEY`, `MAPS_TIMEOUT_MS`. Forbids `mock-dev` when `NODE_ENV=production`. Missing dedicated `GOOGLE_MAPS_SERVER_API_KEY` alias/support.                                                                                          |
| Provider Factory       | `src/config/providers.ts`                                                                          | `createMapsProvider()` instantiates `GoogleMapsProvider`, `MapboxMapsProvider`, `DevMockMapsProvider`, or `DisabledMapsProvider`.                                                                                                                                                                              |
| Maps Interface         | `src/providers/maps/maps.provider.ts`                                                              | Defines `MapsProvider` with `calculateRoute()` and `calculatePickupAndDropoffDetour()`. Does **not** expose Places Autocomplete, Place Details, Geocoding, or Reverse Geocoding.                                                                                                                               |
| Google Routing Adapter | `src/providers/maps/routing-providers.ts`                                                          | `GoogleMapsProvider` calls `https://routes.googleapis.com/directions/v2:computeRoutes` with `X-Goog-Api-Key`, `X-Goog-FieldMask`, timeout + retry handling, and `decodeEncodedPolyline()`. Does not classify quota (`429`) or key authorization (`403`) errors distinctly or provide Places/Geocoding methods. |
| Geospatial Helpers     | `src/providers/maps/geojson.ts`                                                                    | `validateGeoJsonLineString`, `decodeEncodedPolyline`, `haversineDistanceMeters`.                                                                                                                                                                                                                               |
| PostGIS & Matching     | `src/modules/journey-offers/`, `src/modules/journey-discovery/`                                    | Persists `originGeog`, `destinationGeog`, `routeGeog` (SRID 4326), runs PostGIS spatial proximity/corridor queries, caches routes, and computes authoritative route distance/duration via `createMapsProvider()`.                                                                                              |
| Live Tracking & ETA    | `src/modules/tracking/tracking.service.ts`, `src/modules/tracking/eta.service.ts`, `src/realtime/` | Validates driver GPS telemetry, persists to Redis/PostgreSQL, computes approximate ETA via `createMapsProvider()`, and broadcasts `driver.location.updated.v1` to authorized Socket.IO rooms.                                                                                                                  |

### 2.2 Passenger & Driver Web App (`ishara-web-next`)

| Component                  | File Path                                                                                                                                                                           | Current Behavior                                                                                                                                                                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environment Config         | `ishara-web-next/.env.example`                                                                                                                                                      | Uses `NEXT_PUBLIC_MAPS_API_KEY=` instead of `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=`.                                                                                                                                                              |
| Route Stops Preview        | `src/features/passenger/components/RouteStopsMap.tsx`                                                                                                                               | Static illustrative `<svg>` map; does not render Google Maps, real route polylines, pickup/destination markers, or live driver markers.                                                                                                      |
| Search & Dashboard         | `src/features/passenger/screens/RideSearchScreen.tsx`, `src/features/passenger/screens/StudentDashboardScreen.tsx`, `src/features/passenger/data/campusCatalog.ts`                  | Uses static `CAMPUS_STOPS` catalog instead of Places API (New) autocomplete or interactive pickup/destination map selection; quick campus stop presets remain useful shortcuts.                                                              |
| Ride Details & Status      | `src/features/passenger/screens/RideDetailsScreen.tsx`, `RouteStopsScreen.tsx`, `RequestStatusScreen.tsx`                                                                           | Connects to real backend `POST /journeys/search`, `GET /journeys/:id/route`, `GET /tracking/journeys/:id`, Socket.IO, and `POST /bookings`, but renders static `<svg>` `RouteStopsMap` and lacks live Google Map display on active bookings. |
| Driver Trip Creation & Nav | `src/features/trips/components/EditTripForm.tsx`, `CreateTripScreen.tsx`, `TripReadyScreen.tsx`, `NavigationPreviewScreen.tsx`, `src/features/trips/components/RouteMapPreview.tsx` | Uses manual text fields + `RouteMapPreview` static `<svg>` placeholder; lacks Places autocomplete, interactive map route preview, browser geolocation permission handling, and live `POST /tracking/location` ingestion.                     |
| Driver Ops Previews        | `src/features/driver-ops/components/MiniRoutePreview.tsx`, `LiveLocationPreviewMap.tsx`, `RideRequestDetailsScreen.tsx`, `DriverSosScreen.tsx`                                      | Static `<svg>` previews (`MiniRoutePreview`, `LiveLocationPreviewMap`) instead of live coordinates / Google Maps rendering.                                                                                                                  |

### 2.3 Agency Dashboard & Platform Admin

| Application        | Existing Implementation                                                                                                                                                   | Map Readiness                                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agency-dashboard` | Auth-gated shell (`src/components/AgencyAuthGate.tsx`, `src/lib/agency-guard.ts`, `src/lib/client.ts`) verifying `AGENCY_OWNER` / `AGENCY_MANAGER` memberships.           | Can reuse tenant-scoped `GET /api/v1/journeys/agencies/:agencyId` and `GET /api/v1/tracking/journeys/:journeyId` for an operational fleet/journey map panel when journeys exist (without decorative maps). Missing `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` in `.env.example`. |
| `platform-admin`   | Auth-gated shell (`src/components/PlatformAdminAuthGate.tsx`, `src/lib/platform-guard.ts`, `src/lib/client.ts`) displaying server-derived platform roles and permissions. | Can display read-only operational journey/SOS maps gated by `platform:journeys:read` / `platform:sos:read` permissions when backend records exist. Missing `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` in `.env.example`.                                                         |

### 2.4 Shared Packages (`packages/shared-types`, `packages/api-client`)

- `packages/shared-types`: Already defines `Coordinates`, `GeoJsonLineStringDto`, `MatchedJourneyResultDto`, `PublicJourneyRouteDto`, `JourneyTrackingStateDto`, `ApproximateEtaDto`, `DriverLocationUpdatedEvent`. Missing DTOs/Zod schemas for Places Autocomplete suggestions, Place Details, Geocode/Reverse Geocode results, and Route Preview requests/responses.
- `packages/api-client`: Missing typed `maps` resource namespace (`autocompletePlaces`, `getPlaceDetails`, `geocode`, `reverseGeocode`, `previewRoute`).

---

## 3. Identified Gaps & Risks

1. **No Frontend Google Maps Loader:** No centralized singleton script loader, `gm_authFailure` handling, error boundary, or marker/listener lifecycle cleanup exists in `ishara-web-next` (or `agency-dashboard` / `platform-admin`).
2. **Environment Variable Naming Mismatch:** `ishara-updated-backend` checks `MAPS_API_KEY` and `ishara-web-next/.env.example` uses `NEXT_PUBLIC_MAPS_API_KEY`, rather than the required `GOOGLE_MAPS_SERVER_API_KEY` (backend) and `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (frontends). Backward compatibility for `MAPS_API_KEY` should be preserved while prioritizing `GOOGLE_MAPS_SERVER_API_KEY`.
3. **No Places API (New) or Geocoding Integration:** Pickup/destination search is bound to hardcoded `CAMPUS_STOPS`; drivers creating trips cannot pick real addresses or preview routes calculated via backend Google Routes API.
4. **Upstream Google Error Classification & Logging Hygiene:** `fetchJsonWithRetry` in `routing-providers.ts` logs raw `err` without redacting upstream request config if error objects include headers/URLs, and maps HTTP `403`/`429` generically to `ROUTING_PROVIDER_ERROR`. Specific safe mappings (`MAPS_QUOTA_EXCEEDED`, `MAPS_AUTH_FAILED`, `MAPS_TIMEOUT`, `MAPS_UPSTREAM_ERROR`) and explicit key/coordinate redaction are needed.
5. **Security & Key Hygiene Risk:** Any Google API key shared in plain text during development must be rotated/restricted in Google Cloud Console before staging/production use. Never expose `GOOGLE_MAPS_SERVER_API_KEY` via `NEXT_PUBLIC_*`, source code, logs, or reports.

---

## 4. Target Architecture & Key Separation

| Variable                                                | Application                                             | Purpose                                                               | Restrictions Required in GCP                                                                                                                                                                                                                          |
| ------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GOOGLE_MAPS_SERVER_API_KEY` (fallback: `MAPS_API_KEY`) | `ishara-updated-backend`                                | Server-side Routes API, Places API (New) REST calls, Geocoding API    | API restrictions: `Routes API`, `Places API (New)`, `Geocoding API`; IP restrictions where static egress IP exists (or secret manager + rate limits on serverless/Render dynamic IPs)                                                                 |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`                       | `ishara-web-next`, `agency-dashboard`, `platform-admin` | Browser Maps JavaScript API & interactive map rendering / map widgets | HTTP referrer restrictions (`http://localhost:3000/*`, `http://localhost:3003/*`, `http://localhost:3004/*`, and production HTTPS domains); API restriction: `Maps JavaScript API` (and `Places API (New)` only if browser SDK calls Places directly) |

---

## 5. Implementation Sequence

1. **Stage 1 (Completed):** Workspace audit (`docs/GOOGLE_MAPS_INTEGRATION_AUDIT.md`).
2. **Stage 2:** Finalize environment variable & key separation (`GOOGLE_MAPS_SERVER_API_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`), `.env.example` updates, and local untracked `.env` setup without committing/exposing keys.
3. **Stage 3:** Build shared Maps JavaScript API singleton loader (`googleMapsLoader.ts`), `MapErrorBoundary`, `GoogleMapView`, `PlacesAutocompleteInput`, and shared-types / api-client contracts.
4. **Stage 4–6 (Backend & Shared Contracts + Passenger & Driver Integrations):**
   - Implement backend `GoogleMapsServices` (Places API (New) autocomplete/details, Geocoding/Reverse Geocoding, Routes preview) + `/api/v1/maps/*` authenticated, rate-limited, Zod-validated endpoints (`src/modules/maps/`).
   - Extend `@ishaara/shared-types` and `@ishaara/api-client`.
   - Integrate Passenger pickup/destination autocomplete, markers, route polyline/distance/ETA preview, live ride tracking map, and existing `/bookings` flow.
   - Integrate Driver geolocation watcher, active journey map/route polyline/ETA, pickup/destination markers, and existing `/tracking` ingestion flow.
5. **Stage 7:** Add conditional, authorization-gated operational map views in `agency-dashboard` and `platform-admin` tied strictly to real backend data (no decorative maps).
6. **Stage 8:** Add unit tests (config, validation, timeouts, quota `429`, auth `403`, error boundary) and integration tests (backend routes + live Google Maps verification where enabled).
7. **Stage 9–10:** Verify browser rendering, live API calls, deployment docs (local, staging, Vercel, Render, Android), and deliver `docs/GOOGLE_MAPS_INTEGRATION_REPORT.md`.
