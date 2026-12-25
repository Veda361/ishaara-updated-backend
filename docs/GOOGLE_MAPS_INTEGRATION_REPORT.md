# ISHAARA — Google Maps Platform Integration Report

**Date:** 2026-12-16  
**Scope:** End-to-end Google Maps Platform integration across `ishara-updated-backend`, `@ishaara/shared-types`, `@ishaara/api-client`, `ishara-web-next` (Passenger + Driver), `agency-dashboard`, and `platform-admin`.  
**Related Audit:** `docs/GOOGLE_MAPS_INTEGRATION_AUDIT.md`

---

## 1. Executive Summary

Google Maps Platform is now integrated across the ISHAARA modular monolith and its frontend applications while preserving PostgreSQL/PostGIS spatial matching, Redis location caching, Better Auth authorization, Socket.IO room telemetry, and backend-authoritative pricing/ETA calculations.

Key architectural separation:

- **Browser (`NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`):** Loads **Maps JavaScript API** via a single lazy-loaded singleton script (`googleMapsLoader.ts`) wrapped in React Error Boundaries for interactive map rendering, markers, route polylines, and viewport fitting.
- **Server (`GOOGLE_MAPS_SERVER_API_KEY`, fallback `MAPS_API_KEY`):** Handles **Places API (New)** (autocomplete + place details), **Geocoding API** (forward + reverse), and **Routes API** (`directions/v2:computeRoutes`) strictly on `ishara-updated-backend` behind Better Auth authentication, Zod validation, dedicated rate limiting (`createMapsRateLimiter`), request timeouts, quota/auth error mapping, and key/coordinate-redacted Pino logging.

---

## 2. Files Changed & Created

### 2.1 Backend (`ishara-updated-backend`)

- `src/config/env.ts` — Added `GOOGLE_MAPS_SERVER_API_KEY` validation, backward-compatible `MAPS_API_KEY` fallback for `MAPS_PROVIDER=google`, strict `mock-dev` production block.
- `src/config/providers.ts` — Added `getGoogleMapsServerApiKey()` and wired it into `createMapsProvider()`.
- `src/providers/maps/routing-providers.ts` — Hardened `fetchJsonWithRetry` (`MAPS_AUTH_FAILED` on `401`/`403`, `MAPS_QUOTA_EXCEEDED` on `429`, `MAPS_TIMEOUT` on `AbortError`) and prevented raw key/URL logging.
- `src/providers/maps/google-maps-services.ts` _(new)_ — Implemented `GooglePlacesAndGeocodingProvider` (`Places API (New)` autocomplete/details, `Geocoding API` forward/reverse) + non-production `DevMockLocationServices` guard.
- `src/modules/maps/maps.schema.ts` _(new)_ — Strict Zod validation schemas for all `/api/v1/maps/*` endpoints.
- `src/modules/maps/maps.service.ts` _(new)_ — Orchestrates Places, Geocoding, and Routes preview via `createGoogleLocationServices()` & `createMapsProvider()`.
- `src/modules/maps/maps.controller.ts` _(new)_ — Express 5 controllers enforcing `req.auth`.
- `src/modules/maps/maps.routes.ts` _(new)_ — Authenticated, rate-limited `/api/v1/maps` router.
- `src/middleware/rate-limit.ts` — Added `createMapsRateLimiter()` (`60 req / 60s`).
- `src/app.ts` — Mounted `/api/v1/maps`.
- `src/shared/contracts/openapi.ts` — Documented all 5 `/maps/*` endpoints in OpenAPI 3.1.
- `.env.example` — Added `GOOGLE_MAPS_SERVER_API_KEY=` placeholder documentation.
- `src/tests/unit/env.test.ts` — Added env tests for `GOOGLE_MAPS_SERVER_API_KEY` and provider validation.
- `src/tests/integration/google-maps.test.ts` _(new)_ — Unit & Supertest integration tests for Places, Geocoding, Routes, quota/auth/timeout error mapping, validation, and OpenAPI docs.
- `docs/GOOGLE_MAPS_INTEGRATION_AUDIT.md` _(new)_ — Stage 1 codebase audit.
- `docs/GOOGLE_MAPS_INTEGRATION_REPORT.md` _(this report)_.

### 2.2 Shared Packages (`@ishaara/shared-types`, `@ishaara/api-client`)

- `../packages/shared-types/src/models.ts` & `contracts.ts` — Added `PlaceAutocompleteSuggestionDto`, `PlaceDetailsResultDto`, `GeocodeResultDto`, `RoutePreviewResultDto`, and Zod schemas.
- `../packages/api-client/src/resources.ts` — Added `apiClient.maps.{autocompletePlaces, getPlaceDetails, geocode, reverseGeocode, previewRoute}` and `apiClient.admin.{listJourneys, listSos}`.
- `../packages/api-client/src/__tests__/api-client.test.ts` — Added contract tests covering `maps.*` resource methods.

### 2.3 Passenger & Driver Web App (`ishara-web-next`)

- `.env.example` — Standardized on `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=`.
- `package.json` / `package-lock.json` — Installed `@types/google.maps` devDependency.
- `src/lib/maps/googleMapsLoader.ts` _(new)_ — Centralized singleton Google Maps JavaScript API script loader (`gm_authFailure`, missing key, timeout, and network error handling).
- `src/components/maps/MapErrorBoundary.tsx` _(new)_ — React ErrorBoundary isolating map render failures safely.
- `src/components/maps/GoogleMapView.tsx` _(new)_ — Reusable responsive Google Map rendering markers (`pickup`, `destination`, `driver`, `stop`, `sos`), GeoJSON/encoded polylines, `LatLngBounds` fit, recenter button, and listener/overlay cleanup.
- `src/components/maps/PlacesAutocompleteInput.tsx` _(new)_ — Accessible combobox backed by `/api/v1/maps/places/autocomplete`, `/places/details`, `/reverse-geocode`, `AbortController`, keyboard navigation, presets, and geolocation permission error handling.
- **Passenger workflows:**
  - `src/features/passenger/components/RouteStopsMap.tsx` — Replaced static `<svg>` with interactive `GoogleMapView` + live ETA pill.
  - `src/features/passenger/screens/RideSearchScreen.tsx` — Integrated `PlacesAutocompleteInput`, pickup/destination markers, and live Google Routes API distance/duration/polyline preview.
  - `src/features/passenger/screens/RideDetailsScreen.tsx`, `RouteStopsScreen.tsx`, `RequestStatusScreen.tsx` — Wired route geometry & Socket.IO `liveLocationsByJourneyId` live driver pin/ETA onto `GoogleMapView`.
- **Driver workflows:**
  - `src/features/trips/types/index.ts`, `src/features/trips/components/EditTripForm.tsx`, `src/features/trips/components/RouteMapPreview.tsx`, `src/features/trips/screens/TripReadyScreen.tsx`, `src/features/trips/screens/NavigationPreviewScreen.tsx` — Replaced static SVG & simulated navigation position with `PlacesAutocompleteInput`, Google Geocoding/Routes preview, real `navigator.geolocation.watchPosition` telemetry synced to `/api/v1/tracking/location`, and explicit GPS/permission error handling.
  - `src/features/driver-ops/components/MiniRoutePreview.tsx`, `LiveLocationPreviewMap.tsx`, `src/features/driver-ops/screens/DriverSosScreen.tsx` — Replaced static SVG maps with coordinate-backed `GoogleMapView` (and honest unavailable states when GPS access is denied).
- `src/lib/maps/__tests__/googleMapsLoader.test.ts` _(new)_ — Unit tests for loader key check, single script injection, `gm_authFailure`, and timeout handling.

### 2.4 Agency Dashboard & Platform Admin

- `../agency-dashboard/.env.example`, `.gitignore`, `src/components/maps/OperationalGoogleMap.tsx`, `src/components/AgencyOperationsMapPanel.tsx`, `src/components/AgencyAuthGate.tsx` — Added tenant-isolated agency journey/fleet map panel powered by `/api/v1/journeys/agencies/:agencyId`, `/vehicles`, and `/tracking/journeys/:journeyId`.
- `../platform-admin/.env.example`, `.gitignore`, `src/components/maps/OperationalGoogleMap.tsx`, `src/components/PlatformOperationalMapPanel.tsx`, `src/components/PlatformAdminAuthGate.tsx` — Added permission-gated (`platform:sos:read`, `platform:journeys:read`) operational SOS map panel powered by `/api/v1/admin/sos` and `/api/v1/admin/journeys`.

---

## 3. API Integrations Completed

| Capability                       | Endpoint / Service                                                                                  | Purpose                                                                                       |
| -------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Maps JavaScript API              | Browser (`googleMapsLoader.ts`)                                                                     | Interactive maps, markers, polylines, bounds fitting                                          |
| Places API (New) Autocomplete    | `POST /api/v1/maps/places/autocomplete`                                                             | Debounced place search via `places.googleapis.com/v1/places:autocomplete`                     |
| Places API (New) Details         | `POST /api/v1/maps/places/details`                                                                  | Resolve structured coordinates & formatted address via `places.googleapis.com/v1/places/{id}` |
| Geocoding API (Forward)          | `POST /api/v1/maps/geocode`                                                                         | Resolve street address to coordinates                                                         |
| Geocoding API (Reverse)          | `POST /api/v1/maps/reverse-geocode`                                                                 | Resolve device GPS coordinates to human-readable address                                      |
| Routes API                       | `POST /api/v1/maps/routes/preview`, `JourneyOffersService`, `JourneyDiscoveryService`, `EtaService` | Authoritative road route distance, duration, and encoded polyline geometry                    |
| Authoritative Tracking & Booking | Existing `POST /api/v1/tracking/location`, `POST /api/v1/journeys/search`, `POST /api/v1/bookings`  | GPS persistence, PostGIS corridor search, seat locking, and fare authority remain server-side |

---

## 4. Environment Variables & Deployment Guide

| Variable                          | App(s)                                                  | Required                                                            | Secret             | Notes                                                                                              |
| --------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------- |
| `MAPS_PROVIDER`                   | `ishara-updated-backend`                                | Yes (`google` in staging/prod; `mock-dev` allowed only in dev/test) | No                 | Validated in `src/config/env.ts`; `mock-dev` rejected in `NODE_ENV=production`                     |
| `GOOGLE_MAPS_SERVER_API_KEY`      | `ishara-updated-backend`                                | Required when `MAPS_PROVIDER=google`                                | **Yes**            | Private server key (`Routes API`, `Places API (New)`, `Geocoding API`). Never expose to frontends. |
| `MAPS_API_KEY`                    | `ishara-updated-backend`                                | Fallback for `google`; required for `mapbox`                        | **Yes**            | Preserved for backward compatibility                                                               |
| `MAPS_TIMEOUT_MS`                 | `ishara-updated-backend`                                | Optional (default `5000`)                                           | No                 | Bounded HTTP timeout (`500..30000` ms)                                                             |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | `ishara-web-next`, `agency-dashboard`, `platform-admin` | Required for live maps                                              | Public browser key | Restrict strictly via **HTTP referrers** and limit API scope to **Maps JavaScript API**            |

### Deployment Topology Notes

- **Local Development:** Untracked `.env` (backend) and `.env.local` (web frontends); `.env*` patterns are `.gitignore`d across all apps.
- **Vercel (`ishara-web-next`, `agency-dashboard`, `platform-admin`):** Set `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` in Vercel Environment Variables separately per environment (Preview vs Production) using your HTTP-referrer-restricted browser key. Never configure `GOOGLE_MAPS_SERVER_API_KEY` in Vercel project settings.
- **Render (`ishara-updated-backend` API & Worker):** Set `MAPS_PROVIDER=google` and `GOOGLE_MAPS_SERVER_API_KEY` as secret environment variables in Render. Note: Render web services often share dynamic outbound egress IPs unless configured with Static Outbound IP add-ons; only enable GCP IP restrictions if using fixed static egress IPs—otherwise rely on API restrictions, private server isolation, Better Auth auth guards, rate limiting (`createMapsRateLimiter`), and GCP budget/quota alerts.
- **Android App (when deployed):** Provision a separate Android-restricted key in the same GCP project restricted by **Android package name + SHA-1 signing certificate fingerprint** and `Maps SDK for Android`.

---

## 5. Verification Results (Observed After Final Code Edits)

### 5.1 Live Google Maps Platform Verification (Direct Provider + Express HTTP Calls)

Tested against live Google Cloud APIs using `.env` configuration (`MAPS_PROVIDER=google`, secrets redacted):

- **Places API (New) Autocomplete** (`places.autocomplete`): HTTP `200`, returned 5 live suggestions (`Civil Lines`, `Jhansi Railway Station Road`), latency `748–751 ms`.
- **Places API (New) Place Details** (`places.details`): HTTP `200`, returned `25.4467449, 78.5675047` / `25.4434, 78.5542`, latency `153–163 ms`.
- **Geocoding API (Forward)** (`geocoding.forward`): HTTP `200`, `Civil Lines, Jhansi, Uttar Pradesh, India` (`25.4467, 78.5675`), latency `392–402 ms`. _(Note: abbreviated campus acronyms such as `SRGI Jhansi` returned `ZERO_RESULTS` `404 GEOCODE_NOT_FOUND` on strict Geocoding; Places Autocomplete handles landmark/acronym queries.)_
- **Geocoding API (Reverse)** (`geocoding.reverse`): HTTP `200`, `361, Civil Lines, Jhansi, Uttar Pradesh 284001, India`, latency `310–312 ms`.
- **Routes API (`directions/v2:computeRoutes`)**: HTTP `200`, `providerName: "google"`, `distanceMeters: 1792`, `durationSeconds: 492`, encoded polyline decoded into GeoJSON `LineString` (`33` points on test route).
- **Maps JavaScript API (`maps.googleapis.com/maps/api/js?v=weekly`)**: HTTP `200`, `hasError: false`, `325213 bytes`.

### 5.2 Automated Checks & Production Builds

| Target                   | Command                                                                                                                                                                              | Observed Result                                                                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ishaara/shared-types`  | `npm --prefix ../packages/shared-types run typecheck && npm --prefix ../packages/shared-types test && npm --prefix ../packages/shared-types run build`                               | Passed — `tsc --noEmit` 0 errors; **4/4 tests passed**; build succeeded                                                                                                    |
| `@ishaara/api-client`    | `npm --prefix ../packages/api-client run typecheck && npm --prefix ../packages/api-client test && npm --prefix ../packages/api-client run build`                                     | Passed — `tsc --noEmit` 0 errors; **9/9 tests passed**; build succeeded                                                                                                    |
| `ishara-updated-backend` | `npm run format:check && npm run typecheck && npm run lint && npm run build && RUN_POSTGIS_TESTS=true npm test`                                                                      | Passed — Prettier clean, `tsc --noEmit` 0 errors, ESLint 0 errors, build clean, **34/34 test files (142/142 tests) passed** (0 failed, 0 skipped)                          |
| `ishara-web-next`        | `npm --prefix ../ishara-web-next run typecheck && npm --prefix ../ishara-web-next run lint && npm --prefix ../ishara-web-next test && npm --prefix ../ishara-web-next run build`     | Passed — `tsc --noEmit` 0 errors, ESLint 0 errors, **7/7 test files (35/35 tests) passed** (including `googleMapsLoader.test.ts` 4/4), Next.js build succeeded (43 routes) |
| `agency-dashboard`       | `npm --prefix ../agency-dashboard run typecheck && npm --prefix ../agency-dashboard run lint && npm --prefix ../agency-dashboard test && npm --prefix ../agency-dashboard run build` | Passed — 0 errors, **2/2 tests passed**, Next.js build succeeded                                                                                                           |
| `platform-admin`         | `npm --prefix ../platform-admin run typecheck && npm --prefix ../platform-admin run lint && npm --prefix ../platform-admin test && npm --prefix ../platform-admin run build`         | Passed — 0 errors, **2/2 tests passed**, Next.js build succeeded                                                                                                           |
| Bundle Secret Scan       | `grep -rn "GOOGLE_MAPS_SERVER_API_KEY" ../ishara-web-next/.next/static ../agency-dashboard/.next/static ../platform-admin/.next/static`                                              | Clean — **0 occurrences** in client static bundles                                                                                                                         |

### 5.3 Browser Verification Status

- **Verified programmatically:** Client loader behavior, error/timeout/auth-failure guards (`googleMapsLoader.test.ts`), Next.js SSR + production compilation of all map routes, zero `GOOGLE_MAPS_SERVER_API_KEY` leakage in `.next/static`, and HTTP 200 live `maps.googleapis.com/maps/api/js` response.
- **Requires authenticated interactive browser check:** Interactive visual DOM checks inside an authenticated Better Auth Phone OTP session (`/passenger/search`, `/passenger/rides/[rideId]`, `/driver/trips/[tripId]/navigate`, `agency-dashboard` `:3003`, `platform-admin` `:3004`) should be performed in a browser session after starting backend (`3001`) + frontends (`3000`, `3003`, `3004`) and signing in via OTP.

---

## 6. Mandatory Manual Google Cloud Console Actions (Before Staging/Production)

Because the development API key was shared in plain text during setup, treat it as compromised for production use and execute these manual GCP Console steps before deploying:

1. **Rotate & Split Keys in Google Cloud Console (`APIs & Services -> Credentials`):**
   - **Browser Key (`NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`):**
     - Application restriction: **HTTP referrers (websites)**:
       - Dev: `http://localhost:3000/*`, `http://localhost:3003/*`, `http://localhost:3004/*`
       - Prod/Staging: exact HTTPS domains (e.g., `https://app.ishaara.app/*`, `https://agency.ishaara.app/*`, `https://admin.ishaara.app/*`)
     - API restriction: **Maps JavaScript API** only.
   - **Server Key (`GOOGLE_MAPS_SERVER_API_KEY`):**
     - Application restriction: **IP addresses** (when Render static outbound IPs are enabled; omit IP restriction only if using dynamic egress IPs, keeping key server-only in Render secrets).
     - API restriction: **Places API (New)**, **Routes API**, **Geocoding API** only.
   - **Android Key (if applicable):**
     - Application restriction: **Android apps** (package name + SHA-1 fingerprint), restricted to **Maps SDK for Android**.
2. **Delete/Revoke the exposed shared key** once staging/production split keys are active.
3. **Configure Quotas & Billing Alerts:** Enable daily request caps and billing budget notifications (`Google Cloud Billing -> Budgets & alerts`) for Places API (New), Routes API, Geocoding API, and Maps JavaScript API.
