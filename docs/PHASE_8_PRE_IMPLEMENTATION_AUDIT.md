# ISHAARA — Phase 8 Pre-Implementation Audit & Phase 7 Closure Gate

**Audit Date:** 2026-12-12  
**Workspace:** `/home/dev/updated-ishaara`  
**Gate Verdict:** **STOP PHASE 8 IMPLEMENTATION — CRITICAL PHASE 7 WORKFLOWS (7D–7I) REMAIN INCOMPLETE**  
**Overall Readiness Status:** `NOT_READY`

---

## 1. Executive Gate Decision

Per Section 2 (_Mandatory Phase 7 Completion Gate_) and Section 17 (_Final Phase 8 Definition of Done_) of the Phase 8 specification:

> _"If any critical Phase 7 workflow is missing, STOP Phase 8 implementation. Produce a Phase 7 closure report with a prioritized remaining-work list. Do not label Phase 7 complete merely because typecheck, lint or builds pass."_

Direct inspection of source files, routes, hooks, services, API clients, Dockerfiles, and test suites across all six repositories/packages establishes that:

- **Backend Core (Phases 1–6) + Phase 7B + Phase 7C** (`packages/shared-types`, `packages/api-client` core, `ishara-updated-backend`, and Passenger/Driver authentication, route guards, profile completion/editing, driver onboarding/restoration, and agency invitation acceptance in `ishara-web-next`) are **`VERIFIED_COMPLETE`** (with external third-party credentials and local Docker `ishaara_test` PostGIS DB execution noted as `BLOCKED_EXTERNAL_PROVIDER` / `NEEDS_MANUAL_VERIFICATION`).
- **Phases 7D, 7E, 7F, 7G, 7H, and 7I** contain critical unimplemented or shell-only workflows across all four frontend applications and deployment pipelines. Live ride discovery, booking, payment checkout, tracking, chat, SOS, driver document upload/vehicle/journey/booking operations, Agency Owner Dashboard, Platform Admin Dashboard, Playwright E2E suites, and real-PostgreSQL E2E/concurrency test execution against a provisioned DB are missing.

**Therefore, Phase 8 implementation MUST NOT begin until Phases 7D–7I are implemented and verified.**

---

## 2. Classification Summary by Phase 7 Workstream

| Phase  | Scope                                                                                                                                 | Classification       | Summary                                                                                                                                                                                                                                                                                                              |
| :----- | :------------------------------------------------------------------------------------------------------------------------------------ | :------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **7B** | Backend gaps BG-1..BG-5, CORS, mock maps dev config, shared packages, Agency/Admin shells                                             | `VERIFIED_COMPLETE`  | Implemented and tested (`@ishaara/shared-types` `2/2`, `@ishaara/api-client` `5/5`, backend `phase7b-backend-gaps.test.ts` `8/8`, `agency-dashboard` `2/2`, `platform-admin` `2/2`).                                                                                                                                 |
| **7C** | Better Auth session restoration, role guards, Passenger profile completion/editing, Driver onboarding/restoration, Agency invitations | `VERIFIED_COMPLETE`  | Implemented and tested (`ishara-web-next` `22/22` tests, `43/43` static pages + dynamic build; backend `phase7c-identity-onboarding.test.ts` `2/2`). Real-DB `postgres-phase7c-identity.test.ts` (`RUN_POSTGIS_TESTS=true`) requires provisioned local PostGIS DB (`NEEDS_MANUAL_VERIFICATION` / `BLOCKED` locally). |
| **7D** | Live Passenger discovery, bookings, Razorpay checkout, tracking, chat, SOS, ratings, support, Web Push                                | `NOT_IMPLEMENTED`    | All non-auth/profile Passenger screens remain wired to `MOCK_AVAILABLE_RIDES`, `INITIAL_PASSENGER_BOOKINGS`, `MOCK_WALLET_BALANCE_INR`, `localStorage`, and a non-existent `GET /passenger/rides/search` URL.                                                                                                        |
| **7E** | Driver presigned document uploads, vehicles, journey publishing, booking management, GPS ingestion, settlements                       | `NOT_IMPLEMENTED`    | `driverOnboardingService.uploadDocument` returns a Phase 7E deferral stub; `driverOpsService`, `useDriverOps`, `tripMockService`, and `useTripCreation` run on mock data (`MOCK_EARNINGS_DATASETS`) and `localStorage`.                                                                                              |
| **7F** | Complete Agency Owner Dashboard (`agency-dashboard`, port `3003`)                                                                     | `PARTIALLY_COMPLETE` | Only 1 page (`src/app/page.tsx`) with `AgencyAuthGate.tsx` and `evaluateAgencyPortalAccess`; zero UI or wiring for agency CRUD, members, invitations, drivers, vehicles, journeys, bookings, analytics, or settlements.                                                                                              |
| **7G** | Complete Platform Admin Dashboard (`platform-admin`, port `3004`)                                                                     | `PARTIALLY_COMPLETE` | Only 1 page (`src/app/page.tsx`) with `PlatformAdminAuthGate.tsx` and `evaluatePlatformAdminAccess`; zero UI or wiring for overview, users/drivers/agencies/vehicles/journeys/bookings, verification/moderation, finance/reconciliation, SOS/support, security alerts, feature flags, or observability.              |
| **7H** | Cross-application E2E verification, browser tests, live PostgreSQL concurrency & security verification                                | `NOT_IMPLEMENTED`    | Zero Playwright/Cypress E2E tests exist across the workspace; `src/tests/e2e/README.md` is a placeholder; 5 `postgres-*` / `postgis-*` test suites are skipped unless `RUN_POSTGIS_TESTS=true` with local DB `ishaara_test`.                                                                                         |
| **7I** | CI/CD pipelines, multi-app containerization, provider sandbox verification, production config & secret hygiene                        | `PARTIALLY_COMPLETE` | Backend has `Dockerfile`, `docker/Dockerfile`, `docker/docker-compose.yml`, and `.env.example`; missing CI/CD (`.github/`), frontend Dockerfiles, staging validation, external provider sandbox proof (`BLOCKED_EXTERNAL_PROVIDER`), and production secret rotation for shared Firebase Admin SDK JSON & dev keys.   |

---

## 3. Detailed Requirement-by-Requirement Audit Findings

### 3.1 Phase 7B & 7C Foundations (Baseline Verified)

- **Classification:** `VERIFIED_COMPLETE` (unit/Supertest + build) / `NEEDS_MANUAL_VERIFICATION` (live PostgreSQL `postgres-phase7c-identity.test.ts` + external SMS/Google OAuth)
- **Applications & Paths:**
  - `packages/shared-types/src/{roles,models,contracts,index}.ts`
  - `packages/api-client/src/{http-client,resources,socket-client,errors,utils}.ts`
  - `ishara-updated-backend/src/modules/{users,passengers,drivers,driver-invitations,vehicles,journey-offers,payments,agency-members}/`
  - `ishara-web-next/src/features/auth/`, `ishara-web-next/src/features/passenger/screens/{StudentProfileSetupScreen,StudentProfileScreen}.tsx`, `ishara-web-next/src/features/passenger/components/PassengerProfileEditor.tsx`, `ishara-web-next/src/features/driver-onboarding/screens/{AgencyInvitationScreen,AgencySelectionStep,SessionRestorationScreen,ApplicationStatusScreen}.tsx`, `ishara-web-next/src/app/(driver)/driver/invitations/**`
- **Actual Evidence:** Shared Zod DTOs, Better Auth cookie session restoration (`credentials: 'include'`), 12-state `resolveUserRouteDecision`, passenger profile persistence (`campus`, `studentId`, emergency contact), driver onboarding/status restoration, and single-use invitation inspection/accept/decline are implemented and tested.
- **Missing Work / Caveat:** `postgres-phase7c-identity.test.ts` requires a provisioned local PostGIS DB (`RUN_POSTGIS_TESTS=true`); `SMS_PROVIDER=console-dev` and `GOOGLE_CLIENT_*` require live sandbox verification in Phase 7I/8D.
- **Required Verification Test:** `RUN_POSTGIS_TESTS=true` against local `ishaara_test` Docker DB + browser Playwright login/profile/invitation E2E.

---

### 3.2 Phase 7D — Live Passenger Ride Discovery, Booking, Payment, Tracking, Chat, SOS, Ratings, Support & Push

- **Classification:** `NOT_IMPLEMENTED`
- **Applications & Paths:**
  - `ishara-web-next/src/features/passenger/services/passengerService.ts`
  - `ishara-web-next/src/features/passenger/hooks/usePassenger.tsx`
  - `ishara-web-next/src/features/passenger/data/mockPassengerData.ts`
  - `ishara-web-next/src/features/passenger/screens/{RideSearchScreen,RideResultsScreen,RideDetailsScreen,RouteStopsScreen,FareDetailsScreen,PaymentMethodScreen,PaymentSuccessScreen,RequestStatusScreen,MyRidesScreen,PassengerRideHistoryScreen,PassengerSosActiveScreen,RideReviewScreen,PassengerNotificationsScreen,PassengerProfileSubScreens}.tsx`
  - `packages/api-client/src/resources.ts` & `packages/api-client/src/socket-client.ts`
- **Actual Evidence:**
  - `grep` for `webApiClient` across `ishara-web-next/src` confirms **zero** calls from `passengerService.ts`, `usePassenger.tsx`, or any booking/discovery/payment/SOS/review/notification screen.
  - `passengerService.ts` line 26–32 defines `PASSENGER_SERVICE_IS_MOCK` and line 137 calls `fetch(${API_BASE_URL}/passenger/rides/search?...)`, an invalid route (authoritative backend discovery route is `POST /api/v1/journeys/search`).
  - `usePassenger.tsx` persists mock bookings, mock notifications, `MOCK_WALLET_BALANCE_INR`, and mock SOS sessions in `localStorage['ishaara.passenger.flow.v1']`.
  - No Razorpay Checkout SDK script/modal, no Socket.IO live location/booking subscription, no in-app booking chat UI (`/api/v1/conversations`), and no Firebase Web Push (`firebase` SDK / VAPID registration to `/api/v1/notifications/devices`) exist in `ishara-web-next`.
- **Missing Work:**
  1. Extend `@ishaara/api-client` with `tracking`, `conversations`, `sos`, `ratings`, `support`, and `notifications.{list,preferences,registerDevice,revokeDevice}`.
  2. Replace `passengerService.ts` and `usePassenger.tsx` mock calls/localStorage with real `webApiClient.journeys.search`, `bookings.{create,listMine,getById,cancel}`, `payments.{createOrder,verify,requestRefund,listMine,getById}`, and webhook-safe server polling (`GET /payments/:paymentId`).
  3. Integrate Razorpay Checkout on `/passenger/bookings/[bookingId]/payment` without trusting frontend checkout callback alone.
  4. Wire Socket.IO (`socket-client.ts`) for live driver tracking (`driver.location.updated.v1`, booking events), booking-scoped chat (`POST/GET /conversations`), SOS triggers/status (`POST /sos`), ratings (`POST /ratings`), support tickets (`POST /support/tickets`), and Firebase Web Push token registration.
- **Security / Operational Impact:** **CRITICAL.** Launching Passenger web as-is uses fake rides, fake bookings, fake payments, and fake SOS alerts with zero persistence in PostgreSQL or ledger entries.
- **Recommended Remediation:** Execute Phase 7D in full before Phase 8.
- **Test Required:** Supertest/Playwright integration tests covering search (`POST /journeys/search`), concurrent booking seat reservation, Razorpay sandbox order + backend verification, Socket.IO tracking/chat auth isolation, SOS trigger, and rating submission.

---

### 3.3 Phase 7E — Driver Documents, Vehicles, Journey Publishing, Bookings, GPS Ingestion & Settlements

- **Classification:** `NOT_IMPLEMENTED`
- **Applications & Paths:**
  - `ishara-web-next/src/features/driver-onboarding/components/DocumentUploader.tsx`
  - `ishara-web-next/src/features/driver-onboarding/services/driverOnboardingService.ts`
  - `ishara-web-next/src/features/driver-ops/services/driverOpsService.ts`
  - `ishara-web-next/src/features/driver-ops/hooks/useDriverOps.tsx`
  - `ishara-web-next/src/features/driver-ops/data/mockDriverOpsData.ts`
  - `ishara-web-next/src/features/driver-ops/screens/{PassengerRequestsScreen,RideRequestDetailsScreen,DriverEarningsScreen,DriverNotificationsScreen,DriverSosScreen,DriverProfileScreen,DriverProfileSubScreens}.tsx`
  - `ishara-web-next/src/features/trips/services/trip-mock.service.ts`
  - `ishara-web-next/src/features/trips/hooks/useTripCreation.tsx`
  - `ishara-web-next/src/features/trips/screens/{CreateTripScreen,TripReadyScreen,TripDetailsScreen,NavigationPreviewScreen}.tsx`
- **Actual Evidence:**
  - `driverOnboardingService.uploadDocument` returns a Phase 7E deferral error instead of executing `POST /documents/presign-upload` → S3 `PUT` → `POST /documents/:id/confirm` → `POST /drivers/me/documents`.
  - `trip-mock.service.ts` (`tripMockService.isMockService = true`) and `useTripCreation.tsx` generate client-side `TRP-xxxx` IDs into `localStorage` rather than calling `POST /api/v1/journeys` and `POST /api/v1/journeys/:id/publish`.
  - `driverOpsService.ts` computes demo ₹120 increments (`MOCK_EARNINGS_DATASETS`) instead of querying `/api/v1/bookings/driver/requests`, `/api/v1/settlements/me`, `/api/v1/notifications`, `/api/v1/sos`, and `/api/v1/vehicles`.
  - No live browser GPS tracking ingestion (`POST /api/v1/tracking/location`, start/arrive/complete trip actions) or driver↔passenger chat UI exists.
- **Missing Work:**
  1. Implement 3-step presigned upload flow in `DocumentUploader.tsx` & `/driver/documents` (+ vehicle document submission & resubmission).
  2. Connect `/driver/vehicle` to `GET /vehicles`, `POST /vehicles`, and `PATCH /vehicles/:id`.
  3. Replace `tripMockService` with live `POST /journeys`, `POST /journeys/:id/publish`, `POST /journeys/:id/cancel`, and `GET /journeys/me`.
  4. Replace `useDriverOps` mock datasets with `/bookings/driver/requests`, `accept`/`reject`/`complete`, GPS location ingestion (`/tracking/location`), booking chat, SOS triggers, notifications, and `/settlements/me` earnings/settlements.
- **Security / Operational Impact:** **CRITICAL.** Drivers cannot upload verifiable KYC documents, register/verify vehicles, publish real PostGIS journeys, accept/complete bookings, stream GPS, or view real settlements.
- **Recommended Remediation:** Execute Phase 7E in full before Phase 8.
- **Test Required:** Presigned upload + confirm + ownership negative tests, journey publishing authorization gating (`DRIVER_NOT_APPROVED`, `VEHICLE_NOT_APPROVED`), booking state transitions, GPS validation (`POST /tracking/location` staleness/auth checks), and Playwright driver E2E.

---

### 3.4 Phase 7F — Complete Agency Owner Dashboard (`agency-dashboard`)

- **Classification:** `PARTIALLY_COMPLETE`
- **Applications & Paths:**
  - `agency-dashboard/src/app/{layout,page}.tsx`
  - `agency-dashboard/src/components/AgencyAuthGate.tsx`
  - `agency-dashboard/src/lib/{agency-guard,client}.ts`
  - `agency-dashboard/src/lib/__tests__/agency-guard.test.ts`
- **Actual Evidence:**
  - `agency-dashboard/src` contains only 7 source files. Visiting `http://localhost:3003/` authenticates Phone OTP and checks `evaluateAgencyPortalAccess(user)`, then displays a static authenticated placeholder banner inside `AgencyAuthGate.tsx` without agency switching, overview metrics, navigation, or CRUD views.
- **Missing Work:**
  1. Agency registration (`POST /agencies`) and agency profile/settings management (`GET/PATCH /agencies/:id`, agency verification documents).
  2. Context switcher enforcing `X-Agency-Id` across selected owned/managed agencies.
  3. Member management (`GET /agencies/:id/members`), driver invitation console (`POST /agencies/:id/invitations`, resend/revoke/list), and agency driver approval/suspension (`GET /agencies/:id/drivers`, approval/publishing permission controls).
  4. Fleet/vehicle registration, verification upload, and driver-to-vehicle assignment (`POST/GET /vehicles`, assignments).
  5. Agency journey management (`GET /journeys/agencies/:id`, `POST /journeys`, publish/cancel), booking oversight (`GET /bookings/agencies/:id`), analytics (`GET /analytics/agency/overview`), and financial/settlement summaries.
- **Security / Operational Impact:** **CRITICAL.** Agency owners have no operational UI to onboard fleet drivers, assign vehicles, manage agency journeys, or review revenue/bookings, and tenant isolation across multi-agency UI screens is untested.
- **Recommended Remediation:** Implement Phase 7F completely on `agency-dashboard` before Phase 8.
- **Test Required:** Agency owner onboarding, cross-tenant `403` isolation tests, invitation dispatch/revoke E2E, vehicle assignment, and agency journey creation/analytics tests.

---

### 3.5 Phase 7G — Complete Platform Admin Dashboard (`platform-admin`)

- **Classification:** `PARTIALLY_COMPLETE`
- **Applications & Paths:**
  - `platform-admin/src/app/{layout,page}.tsx`
  - `platform-admin/src/components/PlatformAdminAuthGate.tsx`
  - `platform-admin/src/lib/{platform-guard,client}.ts`
  - `platform-admin/src/lib/__tests__/platform-guard.test.ts`
- **Actual Evidence:**
  - `platform-admin/src` contains only 7 source files. Visiting `http://localhost:3004/` validates Phone OTP and `evaluatePlatformAdminAccess(user)`, then renders a static permissions card with no admin operational modules.
- **Missing Work:**
  1. Platform overview dashboard (`GET /admin/overview`) and operational health/metrics (`GET /monitoring/*`, `/health/ready`).
  2. Searchable paginated management views for users, drivers, agencies, vehicles, journeys, and bookings + audited suspend/reactivate actions.
  3. Verification review queues (driver/agency/vehicle document inspection via signed download URLs, approve/reject/request-resubmission with required audit reasons) and moderation queues (reported ratings/messages).
  4. Finance operations & reconciliation UI (payments, failed payments, refunds, agency/driver payables, settlements, run reconciliation, inspect/resolve discrepancies without mutating ledger entries).
  5. SOS incident console & support ticket queue (assign, escalate, internal staff notes, resolve/close), security alerts & audit log search, platform analytics, and feature flag management.
- **Security / Operational Impact:** **CRITICAL.** Platform operators have no interface to approve pending drivers/agencies/vehicles, resolve SOS incidents, handle moderation/support escalations, or reconcile financial discrepancies.
- **Recommended Remediation:** Implement Phase 7G completely on `platform-admin` respecting server-derived `platformPermissions` (`PLATFORM_ADMIN`, `PLATFORM_REVIEWER`, `SUPPORT_AGENT`, `FINANCE_OPERATOR`, `SECURITY_OPERATOR`).
- **Test Required:** Least-privilege RBAC tests per admin role (e.g., verifying `SUPPORT_AGENT` cannot trigger finance reconciliation and `FINANCE_OPERATOR` cannot modify feature flags), audit log verification, and Playwright admin operational flows.

---

### 3.6 Phase 7H — Cross-Application E2E Verification & Live PostgreSQL Suites

- **Classification:** `NOT_IMPLEMENTED`
- **Applications & Paths:**
  - Workspace-wide (`find` confirmed zero `*playwright*` config/test files)
  - `ishara-updated-backend/src/tests/e2e/README.md` (placeholder text only)
  - `ishara-updated-backend/src/tests/integration/{postgis-geospatial,postgres-phase4-concurrency,postgres-phase5-realtime,postgres-phase6-operations,postgres-phase7c-identity}.test.ts`
- **Actual Evidence:**
  - All 5 live-PostgreSQL/PostGIS backend integration test files were skipped (`5 skipped / 27 files`) in the default `npm test` run (`RUN_POSTGIS_TESTS !== 'true'`).
  - Executing `RUN_POSTGIS_TESTS=true npx vitest run src/tests/integration/postgres-phase7c-identity.test.ts` failed due to unprovisioned local Docker PostgreSQL (`provided database credentials for ishaara are not valid` on `localhost:5432`).
  - Zero cross-app browser E2E tests exist for Passenger ↔ Driver ↔ Agency ↔ Admin workflows.
- **Missing Work:** Provision local PostGIS/Redis test harness (`docker compose -f docker/docker-compose.yml up -d` + migrations), run all 5 `RUN_POSTGIS_TESTS=true` suites (including booking overbooking concurrency & double-entry ledger tests), and implement Playwright E2E coverage across all 4 applications.
- **Security / Operational Impact:** **HIGH.** Concurrent seat-reservation race conditions, PostGIS route matching, Socket.IO Redis adapter behavior, and cross-app auth cookies have not yet been verified end-to-end against running servers.
- **Recommended Remediation:** Complete after Phases 7D–7G and integrate into CI.
- **Test Required:** Full Playwright cross-app suite + all 5 `RUN_POSTGIS_TESTS=true` backend suites passing with 0 skips/failures.

---

### 3.7 Phase 7I — Deployment Readiness, Provider Verification & Secret Hygiene

- **Classification:** `PARTIALLY_COMPLETE` / `BLOCKED_EXTERNAL_PROVIDER` / `NEEDS_MANUAL_VERIFICATION`
- **Applications & Paths:**
  - `ishara-updated-backend/{Dockerfile,docker/Dockerfile,docker/docker-compose.yml,.env.example,.gitignore,src/config/env.ts}`
  - `ishara-updated-backend/ai-interview-platform-5e3c9-firebase-adminsdk-fbsvc-8048ce6891.json`
  - `ishara-web-next/.env.example`, `agency-dashboard/.env.example`, `platform-admin/.env.example`
- **Actual Evidence:**
  - `ishara-updated-backend/Dockerfile` defines a non-root (`USER node`) multi-stage Node 24 production build (`dist/index.js` + `HEALTHCHECK`), and `docker-compose.yml` defines PostgreSQL/PostGIS and Redis services.
  - Missing: separate worker CMD/image config for `dist/worker.js` in production deployment manifests, Next.js production `Dockerfile`s for `ishara-web-next` / `agency-dashboard` / `platform-admin`, `.github/workflows` CI/CD pipelines, and cross-origin cookie verification across non-localhost HTTPS staging domains (`SameSite` / `Domain` / `Secure`).
  - **Secret Hygiene Finding:** `ishara-updated-backend/ai-interview-platform-5e3c9-firebase-adminsdk-fbsvc-8048ce6891.json` (Firebase Admin private key JSON) exists in the backend working directory (though listed in `.gitignore` and untracked in `git ls-files`), and `.env` / shared Firebase keys were exposed during development prompts, requiring rotation and secret-manager injection prior to staging/production.
  - **External Providers:** Live sandbox delivery for Twilio/MSG91 SMS OTP, Resend emails, Razorpay sandbox webhooks, Supabase Storage S3 presigned URLs, Google Maps/Mapbox live API, Google OAuth browser flow, FCM Web/Android push, and APNs are unverified (`BLOCKED_EXTERNAL_PROVIDER` until staging credentials & test runs are executed).
- **Recommended Remediation:** Harden production env/cookie validation, add frontend Dockerfiles + worker container config + CI/CD workflows, remove local service-account JSON file from workspace after rotating credentials into staging/production secret manager, and verify all sandbox providers in Phase 8D/8J/8K after 7D–7G complete.

---

## 4. Prioritized Remaining Phase 7 Closure Roadmap

Before re-entering Phase 8:

1. **Priority 1 — Phase 7D (Passenger Live End-to-End Integration in `ishara-web-next`):**
   - Extend `@ishaara/api-client` (`tracking`, `conversations`, `sos`, `ratings`, `support`, `notifications`).
   - Replace `passengerService` & `usePassenger` mock/localStorage workflows with `POST /journeys/search`, `/bookings/*`, Razorpay Checkout + `/payments/*`, Socket.IO live tracking & chat, `/sos`, `/ratings`, `/support/tickets`, and FCM Web Push registration.
2. **Priority 2 — Phase 7E (Driver Live End-to-End Integration in `ishara-web-next`):**
   - Implement presigned document uploads (`POST /documents/presign-upload` → `PUT` → `/documents/:id/confirm` → `/drivers/me/documents`), vehicle management (`/vehicles`), journey creation & publishing (`/journeys`, `/publish`), booking acceptance/rejection/completion, GPS ingestion (`/tracking/location`), chat, SOS, and settlements (`/settlements/me`).
3. **Priority 3 — Phase 7F (Full Agency Owner Dashboard in `agency-dashboard`):**
   - Build multi-page Next.js App Router dashboard on port `3003` covering agency onboarding/profile, tenant context switching, member & invitation workflows, driver approvals, vehicle fleet/assignments, journeys, bookings, analytics, and settlements.
4. **Priority 4 — Phase 7G (Full Platform Admin Dashboard in `platform-admin`):**
   - Build RBAC-enforced admin console on port `3004` covering platform overview, entity oversight, document verification/moderation queues, finance/reconciliation, SOS/support queues, security audit/alerts, analytics, feature flags, and observability.
5. **Priority 5 — Phase 7H (Local PostGIS/Redis + Playwright Cross-App E2E Verification):**
   - Start Docker PostGIS + Redis, run all 5 `RUN_POSTGIS_TESTS=true` backend suites, and build Playwright E2E tests covering Passenger, Driver, Agency, and Admin workflows.
6. **Priority 6 — Phase 7I / Phase 8 Entry (Hardening, Provider Sandboxes, Secret Rotation & Staging):**
   - Only after Priorities 1–5 pass, proceed into Phase 8A–8K (`PHASE_8_ENVIRONMENT_VARIABLES.md`, security audit, database reliability, external sandbox matrix, k6 load testing, observability runbook, backup restore drill, CI/CD, and staging release).
