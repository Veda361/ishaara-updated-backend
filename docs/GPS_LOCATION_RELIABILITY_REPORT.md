# ISHAARA — Geolocation Audit, Reliability Fix & Verification Report

## 1. Root-Cause Audit

When clicking **"Use GPS"** on an Ubuntu laptop physically in Jhansi, ISHAARA displayed:

- Latitude: `26.8376506`, Longitude: `80.9169282`
- Address: `Arya Nagar, Charbagh, Lucknow`
- Reverse-geocoding provider: `google`, `isMock: false`
- Preceded by high-accuracy geolocation error code `3` (`TIMEOUT`), while an Android phone resolved Jhansi accurately.

### Verified Findings Across All Sources

1. **Origin of `(26.8376506, 80.9169282)`:**
   - No hardcoded Lucknow coordinates exist anywhere in `ishara-web-next`, `agency-dashboard`, `platform-admin`, `ishara-updated-backend`, Redis, or PostgreSQL (`RideSearchScreen` catalog and `GoogleMapView` defaults reference Jhansi, not Lucknow).
   - Those coordinates came directly from **the Ubuntu desktop browser's `navigator.geolocation` provider** estimating location via Wi-Fi / ISP IP egress (Charbagh, Lucknow) after high-accuracy OS positioning timed out with code `3`.
2. **Backend Reverse Geocoding (`/api/v1/maps/reverse-geocode`):**
   - `MapsService.reverseGeocode` and `GooglePlacesAndGeocodingProvider.reverseGeocode` accurately passed the received coordinates to `maps.googleapis.com/maps/api/geocode/json` (`providerName: 'google'`, `isMock: false`). Google did not guess Lucknow; it reverse-geocoded the coordinates sent from the browser.
3. **Why ISHAARA Accepted & Amplified the Wrong Location:**
   - **Auto-acceptance without confirmation (`PlacesAutocompleteInput.tsx`):** Previously, whenever `isLowAccuracy === false` (`accuracy <= 100m`), `PlacesAutocompleteInput` immediately called `onSelectPlace` and filled the input without letting the user review coordinates, accuracy, timestamp, or resolved address first.
   - **Coordinate overwrite bug (`PlacesAutocompleteInput.tsx`):** `selectedPlace.coordinates` used `{ latitude: geocoded.latitude, longitude: geocoded.longitude }` from Google Geocoding instead of preserving `fresh.position.coordinates`.
   - **Silent field overwrite (`BasicDetailsStep.tsx`):** Clicking "Use current location" immediately wrote `"Current Location (lat, lng)"` into `values.address` without review/confirmation.
   - **Misleading labels & missing manual map pin selection:** The button said `"Use GPS"` and `navigationTelemetry.ts` labeled fixes `'Active & accurate'` / `'Device GPS / high-accuracy browser geolocation'` even though the W3C Geolocation API does not expose or guarantee a hardware receiver identifier. No click-to-select manual map pin fallback existed on `GoogleMapView`.
   - **Tracking & Persistence:** `tracking.service.ts` already enforces timestamp freshness, `TRACKING_MAX_ACCURACY_METERS`, Redis/PostgreSQL newest-timestamp resolution (`pickNewestLocationSnapshot`), and teleport spoofing checks; `navigationTelemetry.ts` blocks `TRP-*` local preview trips (`MOCK_PREVIEW_ONLY`) and coarse positions (`COARSE_ACCURACY_NOT_SYNCED`).

---

## 2. Implemented Changes

### Centralized Geolocation & Reverse-Geocoding Snapshot Service

- `packages/api-client/src/location.ts` (exported via `packages/api-client/src/index.ts` and re-exported by `ishara-web-next/src/lib/location/browserGeolocation.ts`):
  - Validates finite coordinates, rejects `(0,0)`, requires valid positive `accuracy`, rejects stale (`maxStaleMs: 30_000`) and future-drifted timestamps, sets `enableHighAccuracy: true` and `maximumAge: 0` by default, and cleans up `watchPosition` listeners on unmount.
  - Handles `PERMISSION_DENIED` (`1`), `UNAVAILABLE` (`2`), `TIMEOUT` (`3`), and `STALE` separately without substituting fallback coordinates.
  - Adds `detectDeviceLocationProfile()` (advisory disclosure distinguishing mobile/Android browsers from desktop/laptop browsers such as Ubuntu Linux where code `3` timeouts and ISP IP city estimates like Lucknow commonly occur, while explicitly stating the browser API never guarantees a hardware GPS source).
  - Adds `getHonestLocationStatusPresentation()` using exact UI labels:
    - `Fresh device location`
    - `Approximate location`
    - `Manual pickup selection`
    - `Location unavailable`
    - `Stale location`
  - Adds `buildReverseGeocodedSnapshot()` preserving authoritative `coordinates` (`sourceCoordinates`) while keeping Google's snapped `geocodedCentroid` only as reference metadata.

### Backend & Shared Contracts

- `packages/shared-types/src/models.ts` & `packages/shared-types/src/contracts.ts`: Added optional `queriedCoordinates` to `GeocodeResultDto` and `geocodeResultSchema`, preserving backward compatibility.
- `ishara-updated-backend/src/providers/maps/google-maps-services.ts`: Populated `queriedCoordinates` in `GooglePlacesAndGeocodingProvider.reverseGeocode` and `DevMockLocationServices.reverseGeocode` without altering `latitude`/`longitude` contract fields.

### Frontend UX, Manual Map Picker & Disclosures

- `ishara-web-next/src/components/maps/GoogleMapView.tsx`: Added `interactiveSelection` and `onSelectCoordinates` map click listener with crosshair cursor and listener cleanup.
- `ishara-web-next/src/components/maps/PlacesAutocompleteInput.tsx`:
  - Renamed `"Use GPS"` to `"Use Current Location"` and added `"Pick on Map"` toggle.
  - Executes fresh geolocation -> validates accuracy/timestamp -> displays coordinates, accuracy radius, timestamp, device/source disclosure, and resolved address (or reverse-geocoding error without losing coordinates) -> requires clicking **Confirm Pickup Location**, **Pick Manually on Map**, or **Discard & Search Manually** before updating pickup.
  - Never overwrites device or manually clicked coordinates with Google's reverse-geocoded centroid.
- `ishara-web-next/src/features/passenger/screens/RideSearchScreen.tsx`: Added inline **"Manual Pickup Selection on Map"** toggle and pickup status summary showing confirmed/manual coordinates and accuracy.
- `ishara-web-next/src/features/driver-onboarding/screens/BasicDetailsStep.tsx`: Added explicit **Confirm Address** / **Enter Manually** review step with coordinates, accuracy, reverse-geocoded address, and desktop disclosure before writing to `values.address`.
- `ishara-web-next/src/features/trips/utils/navigationTelemetry.ts`, `ishara-web-next/src/features/trips/screens/NavigationPreviewScreen.tsx`, and `ishara-web-next/src/features/driver-ops/utils/sosLocation.ts`: Adopted honest status labels, added Location Availability & Device Environment rows, desktop warning banner, and exact coordinate-keyed address association.

---

## 3. Verification Results

- **`@ishaara/shared-types`:** `typecheck`, `vitest run` (1 file, 5/5 passed), and `build` exited `0`.
- **`@ishaara/api-client`:** `typecheck`, `vitest run` (1 file, 12/12 passed), and `build` exited `0`.
- **`ishara-web-next`:** `typecheck`, `eslint .`, `vitest run` (8 files, 47/47 tests passed, including all 10 geolocation/device/tracking tests in `src/lib/location/__tests__/gpsPipeline.test.ts`), and clean `next build` exited `0`.
- **`agency-dashboard`:** `typecheck`, `eslint .`, `vitest run` (1 file, 2/2 passed), and `next build` exited `0`.
- **`platform-admin`:** `typecheck`, `eslint .`, `vitest run` (3 files, 8/8 passed), and `next build` exited `0`.
- **`ishara-updated-backend`:** `tsc --noEmit`, `eslint .`, `RUN_POSTGIS_TESTS=true npm test` (42 files, 179/179 tests passed, including `src/tests/integration/google-maps.test.ts` and `src/tests/unit/tracking-accuracy.test.ts`), and `tsc -p tsconfig.build.json` exited `0`.

> **Physical Device Verification Required:** Automated Vitest tests use deterministic W3C Geolocation & Fetch mocks. Final live browser checks on your physical Android phone (to verify live Jhansi coordinates & confirmation UX) and Ubuntu laptop (to verify desktop warning + manual Jhansi map pin confirmation) should be performed manually after restarting the local frontend dev/production server on port `3000`.
