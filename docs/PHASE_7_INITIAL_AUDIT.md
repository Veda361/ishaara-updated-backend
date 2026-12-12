# ISHAARA — Phase 7 Initial Codebase & Architecture Audit

**Audit Date:** 2026-12-12  
**Audit Scope:** Full workspace inspection across `/home/dev/updated-ishaara/ishara-updated-backend` (Phases 1–6) and `/home/dev/updated-ishaara/ishara-web-next` (existing web frontend).  
**Status:** **PHASE 7A Complete — Ready for Architectural Confirmation Before Implementation**

---

## 1. Executive Summary

The ISHAARA workspace currently consists of two separate Git repositories under `/home/dev/updated-ishaara`:

1. **`ishara-updated-backend`** — A production-oriented Modular Monolith implementing Phases 1–6 (`Node.js 24`, `Express 5`, `TypeScript strict ESM/NodeNext`, `Prisma 7`, `Neon PostgreSQL + PostGIS`, `Redis + ioredis`, `Socket.IO + Redis adapter`, `BullMQ`, `Better Auth`, `Zod`, `Pino`, `OpenAPI 3.1`, port `3001`, API prefix `/api/v1`).
2. **`ishara-web-next`** — A `Next.js 15.3` (`React 19.1`, `TypeScript 5.8`, CSS Modules + design tokens) web prototype containing **50 route pages** covering public entry, shared auth UI, Passenger UI flows, and Driver onboarding/operations/trip-creation UI flows — currently backed **almost entirely by local mock adapters and browser `sessionStorage`/`localStorage` state**.

### Key Audit Conclusion

- **Existing:** Solid backend domain/API foundation (Phases 1–6) + rich Passenger & Driver UI/UX screens and Figma design system (`src/styles/tokens.css`) inside `ishara-web-next`.
- **Missing:**
  - **Agency Owner Dashboard** (0% implemented — no routes or app).
  - **Platform Admin Dashboard** (0% implemented — no routes or app).
  - **Shared typed API client / OpenAPI contract layer / Socket.IO client / Firebase Web Push client / Razorpay checkout integration / S3 presigned document upload flow**.
  - **Automated frontend tests** (zero test runner or tests in `ishara-web-next`).
  - **Android native application** (no Android repository or codebase exists in `/home/dev/updated-ishaara`).
- **Broken / Disconnected:** `passengerService.searchAvailableRides` calls `GET ${API_BASE_URL}/passenger/rides/search?...` when live mode is forced, whereas the real backend route is `POST /api/v1/journeys/search`. All other frontend services use mock adapters (`APP_CONFIG.authMode = 'mock-development'`).

---

## 2. Repository & Environment Inventory

### 2.1 Directory Topology (`/home/dev/updated-ishaara`)

| Directory                 | Git Repo | Stack                                                                           | Role                                                                  |
| :------------------------ | :------- | :------------------------------------------------------------------------------ | :-------------------------------------------------------------------- |
| `ishara-updated-backend/` | Yes      | Node 24, Express 5, TS strict, Prisma 7, PostGIS, Redis, Socket.IO, BullMQ      | Authoritative unified backend (`http://localhost:3001/api/v1`)        |
| `ishara-web-next/`        | Yes      | Next.js 15.3 App Router, React 19.1, TS 5.8 strict, CSS Modules, `lucide-react` | Existing web frontend (Public, Auth, Passenger, Driver UI prototypes) |

**Missing Applications / Packages:**

- No `agency-dashboard` app (or `/agency` routes).
- No `platform-admin` app (or `/admin` routes).
- No Android application folder.
- No shared monorepo `packages/api-client`, `packages/shared-types`, or `packages/validation`.

### 2.2 Baseline Verification Status (Observed)

| Repository               | Check                        | Status          | Notes                                                      |
| :----------------------- | :--------------------------- | :-------------- | :--------------------------------------------------------- |
| `ishara-web-next`        | `npm run typecheck`          | **Passed**      | `tsc --noEmit` (0 errors)                                  |
| `ishara-web-next`        | `npm run lint`               | **Passed**      | `eslint .` (0 errors)                                      |
| `ishara-updated-backend` | Backend foundation & Phase 6 | **Implemented** | Port `3001` configured; `OPENAPI` document version `0.6.0` |

### 2.3 Backend Provider Configuration Audit (`ishara-updated-backend/.env`)

| Subsystem                              | Configured Value                                                                          | Integration Impact for Phase 7                                                                                                        |
| :------------------------------------- | :---------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ |
| `PORT` / `APP_URL` / `BETTER_AUTH_URL` | `3001` / `http://localhost:3001`                                                          | All frontends must target `http://localhost:3001`                                                                                     |
| `CORS_ALLOWED_ORIGINS`                 | `http://localhost:3000,http://localhost:4000,http://localhost:5173,http://localhost:3001` | Must include every local/staging frontend origin (e.g., if Agency/Admin/Driver apps run on ports `3002`/`3003`/`3004`)                |
| `GOOGLE_CLIENT_ID` / `SECRET`          | Set (`enabled: true` in `authConfig`)                                                     | Better Auth Google OAuth is active server-side                                                                                        |
| `SMS_PROVIDER`                         | `console-dev`                                                                             | OTP codes log in backend console during local dev; Phone OTP Better Auth endpoints are ready                                          |
| `EMAIL_PROVIDER`                       | `resend`                                                                                  | Configured with sender & API key                                                                                                      |
| `PUSH_PROVIDER`                        | `fcm` (`ai-interview-platform-5e3c9`)                                                     | `GET /api/v1/notifications/push-config` serves public Web Push config + VAPID key                                                     |
| `STORAGE_PROVIDER`                     | `supabase`                                                                                | S3-compatible presigned upload/download ready (`POST /api/v1/documents/presign-upload`)                                               |
| `PAYMENT_PROVIDER`                     | `razorpay`                                                                                | Public/secret/webhook keys configured; Razorpay Checkout SDK required in Passenger UI                                                 |
| `MAPS_PROVIDER`                        | **`disabled`** (`MAPS_API_KEY` empty)                                                     | **Blocker for live route calculation & journey publishing** unless switched to `mock-dev` (dev/test) or given valid Google/Mapbox key |
| `DOCUMENT_VERIFICATION_PROVIDER`       | `disabled` (DigiLocker empty)                                                             | Manual reviewer workflow via `verification` module is active                                                                          |

---

## 3. Existing Frontend Audit (`ishara-web-next`)

### 3.1 Architecture & Design System

- **Routing:** Next.js App Router with 50 `page.tsx` routes grouped into `(public)`, `(auth)`, `(passenger)`, and `(driver)`.
- **Styling:** Custom CSS Modules + centralized Figma-derived design tokens in `src/styles/tokens.css` (Plus Jakarta Sans / Inter typography, brand purples/indigos `#4f41fa` / `#0b46f6`, status colors, spacing, radii, shadows). Note: Tailwind CSS is **not** installed in `ishara-web-next`.
- **Shared Components (`src/components/`):** `AppProviders`, `BrandLogo`, `PageContainer`, `PrimaryButton`, `SecondaryButton`, `FormField`, `StepIndicator`, `LoadingState`, `ErrorMessage`, `AuthLayout`, `AuthHeader`, `AuthRouteGate`, `OtpInput`, `RoleSelector`, `AccountSelection`, `WelcomeHero`, and animation primitives.
- **Documentation (`ishara-web-next/docs/USER_FLOWS.md`):** Documents 56 Figma frames (`ummTZojuL2lxBpBKMGX1KU`) mapped to Passenger and Driver flows.

### 3.2 Route & Implementation Status Matrix

| Route Group / Domain         | Implemented Routes (UI Pages)                                                                                                                                                                                                                                                                                                                  | Data Source & Current State                                                                                                                                                                                       | Gap Summary                                                                                                                                                                                                                                                              |
| :--------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Public & Shared Auth**     | `/`, `/auth/select-account`, `/login`, `/verify-otp`, `/setup-profile` (5 pages)                                                                                                                                                                                                                                                               | **Mock-only:** `mockAuthAdapter`, `MOCK_LINKED_ACCOUNTS`, `AuthSessionProvider` (`sessionStorage`)                                                                                                                | Not wired to Better Auth (`/api/v1/auth/*`), `/users/me`, `/passengers/me`, or `/drivers/onboard`                                                                                                                                                                        |
| **Passenger Portal**         | `/passenger`, `setup-profile`, `dashboard`, `search`, `results`, `rides/[rideId]`, `rides/[rideId]/route`, `requests/[requestId]`, `my-rides`, `bookings/[bookingId]/{fare,payment,success,review}`, `profile`, `notifications`, `history`, `saved-locations`, `payment-methods`, `support`, `settings`, `sos` (21 pages)                      | **Mock-only:** `MOCK_AVAILABLE_RIDES`, `INITIAL_PASSENGER_BOOKINGS`, `MOCK_WALLET_BALANCE_INR`, `PassengerProvider` (`localStorage`). Live `searchAvailableRides` hits non-existent `GET /passenger/rides/search` | Disconnected from `POST /journeys/search`, `POST /bookings`, Razorpay Checkout + `POST /payments/{orders,verify}`, `GET/POST /conversations`, Socket.IO tracking, `POST /sos`, `POST /ratings`, `POST /support/tickets`, FCM Web Push                                    |
| **Driver Portal**            | `/driver`, `login`, `restoring`, `onboarding`, `onboarding/submitted`, `status`, `agency-status`, `readiness`, `dashboard`, `trips/create`, `trips/[tripId]/{ready,navigate,[tripId]}`, `requests`, `requests/[requestId]`, `profile`, `notifications`, `earnings`, `sos`, `history`, `vehicle`, `documents`, `support`, `settings` (24 pages) | **Mock-only:** `mockDriverOnboardingAdapter`, `DEMO_TRANSIT_AGENCIES`, `tripMockService`, `MOCK_EARNINGS_DATASETS`, `DriverOnboardingProvider` (`localStorage`), `DriverOpsProvider`                              | Disconnected from `/drivers/onboard`, `/documents/presign-upload` + `/confirm`, `/invitations/:token/*`, `/vehicles`, `/journeys` + `publish`, `/bookings/driver/requests` + `accept/reject/complete`, `/settlements/me`, `/tracking/location`, `/conversations`, `/sos` |
| **Agency Owner Dashboard**   | **None (0 pages)**                                                                                                                                                                                                                                                                                                                             | **Missing**                                                                                                                                                                                                       | Entire application missing                                                                                                                                                                                                                                               |
| **Platform Admin Dashboard** | **None (0 pages)**                                                                                                                                                                                                                                                                                                                             | **Missing**                                                                                                                                                                                                       | Entire application missing                                                                                                                                                                                                                                               |

### 3.3 Missing End-to-End Workflows in `ishara-web-next`

1. **In-App Passenger ↔ Driver Messaging UI:** Backend Phase 5 provides `/api/v1/conversations/*` and Socket.IO `message.created.v1` / `message.read.v1`, but neither Passenger nor Driver UI has a chat screen.
2. **Agency Driver Invitation Acceptance UI:** Backend Phase 2 uses secure hashed invite tokens (`GET /api/v1/invitations/:token`, `POST /api/v1/invitations/:token/accept|reject`), whereas frontend `AgencySelectionStep` simulates searching a static list (`DEMO_TRANSIT_AGENCIES`).
3. **Presigned Document Upload Pipeline:** Frontend `DocumentUploader` creates `URL.createObjectURL(file)` locally instead of executing backend's 3-step S3/Supabase flow (`POST /documents/presign-upload` → browser `PUT` → `POST /documents/:id/confirm` → `POST /drivers/me/documents` or `/vehicles/:id/documents` or `/agencies/:id/verification/documents`).
4. **Live Geospatial Coordinate Picker & Route Preview:** `CreateTripScreen` and `RideSearchScreen` operate on hardcoded campus stop names without geocoding/coordinates required by `POST /api/v1/journeys` and `POST /api/v1/journeys/search`.
5. **Razorpay Checkout & Webhook-Safe Polling:** Payment screens simulate instant UPI/card/wallet success rather than opening Razorpay Checkout from `POST /api/v1/payments/orders` and polling `GET /api/v1/payments/:paymentId` / `GET /api/v1/bookings/:bookingId`.
6. **Realtime Socket.IO + Web Push:** `socket.io-client` and `firebase` client SDK are absent from `ishara-web-next/package.json`.

---

## 4. Backend Contract & API Readiness Audit (For Frontend Integration)

Inspection of `ishara-updated-backend/src/app.ts`, `src/modules/*/*.routes.ts`, and `src/shared/contracts/openapi.ts` (`version: '0.6.0'`) shows **142 documented OpenAPI path entries** across Phases 1–6 plus Better Auth (`/api/v1/auth/*splat`).

### 4.1 Identified Minimal Backend Contract Gaps

Before full integration across all four applications, the following small, backward-compatible backend gaps were discovered:

| ID       | Gap                                                                                                                                                                                                                                     | Affected Frontend(s)                       | Recommended Minimal Backward-Compatible Resolution                                                                                                                                                                                           |
| :------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **BG-1** | `GET /api/v1/users/me` (`UsersRepository.findProfileById`) returns `globalRole` and `agencyMemberships`, **but omits `platformRoles`, `isPlatformReviewer`, and resolved `platformPermissions`**.                                       | Platform Admin Dashboard                   | Include `platformRoles` & effective `platformPermissions` in `GET /api/v1/users/me` (or add `GET /api/v1/admin/me/permissions`) derived via `resolvePlatformAuthForUser()`.                                                                  |
| **BG-2** | `vehicles.routes.ts` has no list endpoint (`GET /api/v1/vehicles` or `GET /api/v1/vehicles/me` / agency vehicle listing). Only `GET /api/v1/vehicles/:vehicleId` exists.                                                                | Driver App & Agency Owner Dashboard        | Add `GET /api/v1/vehicles` scoped server-side to the authenticated driver's own vehicles or authorized `?agencyId=` (via agency context).                                                                                                    |
| **BG-3** | `journey-offers.routes.ts` has `GET /api/v1/journeys/me`, **but no agency-owner endpoint to list/manage all journeys belonging to an agency** (`GET /api/v1/journeys/agencies/:agencyId` or `GET /api/v1/agencies/:agencyId/journeys`). | Agency Owner Dashboard                     | Add tenant-isolated `GET /api/v1/agencies/:agencyId/journeys` gated by `createRequireAgencyContext`.                                                                                                                                         |
| **BG-4** | `payments.routes.ts` has `POST /orders`, `POST /verify`, `POST /refunds`, and `GET /:paymentId`, **but no list endpoint for a passenger's or driver's payment/receipt history** (`GET /api/v1/payments/me`).                            | Passenger App (Payment History / Receipts) | Add paginated `GET /api/v1/payments/me` scoped to `req.auth.user.id`.                                                                                                                                                                        |
| **BG-5** | `agencies.routes.ts` has `GET /agencies/:agencyId`, **but no authenticated list/directory or `GET /agencies/me`** beyond the minimal summary in `GET /users/me`. Also drivers currently see an agency search screen in `USER_FLOWS.md`. | Agency Owner Dashboard & Driver App        | Ensure Agency Owner Dashboard uses `agencyMemberships` from `/users/me` + `GET /agencies/:agencyId` (or add `GET /agencies/me`). Confirm whether driver-initiated agency browsing is needed alongside owner-initiated `/invitations/:token`. |
| **BG-6** | `notifications` module has `GET /notifications`, `POST /notifications/:id/read`, preferences, device tokens, and `push-config`, but no `POST /notifications/read-all` convenience if desired.                                           | Passenger & Driver Apps                    | Optional convenience; single-item mark-read already works.                                                                                                                                                                                   |

---

## 5. Integration & Security Risks

### 5.1 Integration Risks

1. **R1 — Endpoint Path & Schema Mismatch (`passengerService`):** `ishara-web-next` attempts `GET /passenger/rides/search`, whereas backend exposes `POST /api/v1/journeys/search` requiring GeoJSON/lat-lng coordinates and ISO datetimes.
2. **R2 — `MAPS_PROVIDER=disabled` in Backend `.env`:** Journey publishing (`POST /journeys/:id/publish`) and ETA calculation require an active `MapsProvider` (`mock-dev` in local development, or `google`/`mapbox` with real `MAPS_API_KEY`). Leaving `disabled` causes route calculation errors when creating live trips.
3. **R3 — Multi-App Cookie & CORS Alignment:** Backend Better Auth issues `HttpOnly`, `SameSite=Lax` cookies with `cookiePrefix: 'ishaara'`, and `CORS_ALLOWED_ORIGINS` strictly gates both HTTP CORS and `authConfig.trustedOrigins` + Socket.IO CORS (`socketConfig`). Running 4 frontends on separate ports (e.g. `3000`, `3002`, `3003`, `3004`) requires:
   - Adding all active frontend origins to backend `CORS_ALLOWED_ORIGINS`.
   - Using `credentials: 'include'` on every browser `fetch` and Socket.IO handshake.
   - Using consistent `localhost` hostnames (not mixing `localhost` and `127.0.0.1`, because cookies & CORS origins differ).
4. **R4 — Role & State Model Divergence:**
   - Frontend `AccountRole` uses `'DRIVER_CONDUCTOR' | 'PASSENGER'` and treats driver onboarding (`DriverType: 'INDIVIDUAL' | 'AGENCY'`) client-side.
   - Backend enforces `GlobalRole` (`PASSENGER | INDIVIDUAL_DRIVER`), `DriverCategory` (`INDIVIDUAL | AGENCY`), `AgencyRole` (`AGENCY_OWNER | AGENCY_MANAGER | AGENCY_DRIVER`), and `PlatformRole` (`PLATFORM_ADMIN | PLATFORM_REVIEWER | SUPPORT_AGENT | FINANCE_OPERATOR | SECURITY_OPERATOR`).
   - Integration must treat backend roles/memberships as authoritative and never let onboarding UI forms self-assign privileged roles.
5. **R5 — Styling / Architecture Decision Across Apps:** `ishara-web-next` uses CSS Modules + `src/styles/tokens.css` (without Tailwind), whereas the Phase 7 prompt prefers Tailwind CSS for new web apps. Using CSS Modules / Tailwind consistently via shared design tokens or shared component packages prevents visual drift.

### 5.2 Security Risks

1. **S1 — Client-Side Auth Guard Bypassable in Dev State (`sessionStorage`):** `useAuthGuard` currently reads `sessionStorage['ishaara.auth.session.v1']`. Any user can edit `sessionStorage` to flip `step` to `PROFILE_COMPLETED` or `role`. Once integrated, every protected screen must bootstrap from server-verified Better Auth session (`/api/v1/auth/get-session` + `/api/v1/users/me`) and rely on backend 401/403 enforcement.
2. **S2 — Embedded QA Verification & Payment Outcome Simulators:** `ApplicationStatusScreen.tsx` renders an interactive QA bar (`setQaVerificationStatus`, `setQaAgencyMembershipStatus`), and `passengerService.ts` has `simulateOutcome`/`simulateFailure` flags and fake `ISH1234...` transaction receipts. These mock/QA controls must be completely removed or strictly gated out of live integration mode.
3. **S3 — Secret Isolation Warning:** `ishara-updated-backend/` holds live credentials in `.env` and `ai-interview-platform-5e3c9-firebase-adminsdk-*.json`. Frontend apps must **only** consume public values (`NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, and public Firebase config from `GET /api/v1/notifications/push-config`).
4. **S4 — Idempotency & Payment Authority:** Backend requires client-generated `idempotencyKey` (`>= 8` chars) on `POST /bookings`, `POST /payments/orders`, and `POST /payments/refunds`, and requires HMAC verification (`POST /payments/webhooks/:provider`, `POST /payments/verify`). Frontend must never mark bookings `CONFIRMED`/`PAID` from Razorpay handler callbacks alone without re-fetching backend confirmation.

---

## 6. Target Architecture & Dependencies

### 6.1 Recommended Multi-App Topology

To preserve `ishara-web-next` investments while satisfying the requirement for **four independently deployable frontend applications** communicating with **one unified backend (`http://localhost:3001/api/v1`)**:

- **Option A (Recommended — Modular Separation under `/home/dev/updated-ishaara`):**
  - Keep `ishara-updated-backend/` unchanged in location (port `3001`).
  - Extract a lightweight shared frontend workspace/package layer (`packages/api-client`, `packages/shared-types`) or shared contract library consumed by:
    1. **Passenger Web App** (`apps/passenger` or refactored Passenger routes from `ishara-web-next`, port `3000`).
    2. **Driver Web App** (`apps/driver` or separated Driver routes extracted from `ishara-web-next`, port `3002`). _(Note: No Android app exists in the workspace; confirm with user whether Driver & Passenger should stay in `ishara-web-next` split-by-portal vs separated into `apps/passenger` + `apps/driver`, plus new `apps/agency-dashboard` on port `3003` and `apps/platform-admin` on port `3004`.)_
    3. **Agency Owner Dashboard** (`apps/agency-dashboard`, Next.js App Router + TypeScript strict + Tailwind / shared tokens, port `3003`).
    4. **Platform Admin Dashboard** (`apps/platform-admin`, Next.js App Router + TypeScript strict + Tailwind / shared tokens, port `3004`).

### 6.2 Shared Dependencies Required for Live Integration

- `better-auth` client (`better-auth/react` or typed Better Auth fetch client matching backend `/api/v1/auth/*` + Phone OTP plugin).
- `socket.io-client` for authenticated realtime subscriptions (`driver.location.updated.v1`, `booking.*.v1`, `message.*.v1`, `sos.*.v1`, `journey.*.v1`).
- `zod` for client-side request/form validation aligned with backend contracts.
- `firebase` client SDK (optional progressive web push via `GET /api/v1/notifications/push-config` + `POST /api/v1/notifications/device-tokens`).
- Razorpay Checkout browser script (`https://checkout.razorpay.com/v1/checkout.js`) loaded on Passenger payment checkout only.
- `vitest` + `@testing-library/react` (and/or Playwright) for frontend unit/integration/authorization verification.

---

## 7. Recommended Implementation Order (Phase 7B–7I)

1. **Phase 7B — Architecture & Shared Contract Foundation:**
   - Resolve minimal backend listing/introspection gaps (`BG-1`–`BG-4`: platform permissions on `/users/me`, `GET /vehicles`, `GET /agencies/:agencyId/journeys`, `GET /payments/me`) with tests and OpenAPI updates.
   - Update backend `CORS_ALLOWED_ORIGINS` for all 4 app ports (`3000`, `3002`, `3003`, `3004`) and confirm `MAPS_PROVIDER` strategy (`mock-dev` for local dev testing vs real key).
   - Build shared typed API client (`packages/api-client`), response/error normalizers, idempotency helper, Better Auth session client, and Socket.IO client wrapper.
2. **Phase 7C — Shared Authentication & Identity Integration:**
   - Replace `mockAuthAdapter` and `sessionStorage` trust in `ishara-web-next` with Better Auth Phone OTP + Google OAuth + `/users/me` server session bootstrap.
   - Remove QA simulator controls from production paths.
3. **Phase 7D — Passenger Application Live Integration:**
   - Wire `POST /journeys/search` (with stop→coordinate mapping), `POST /bookings` (with idempotency keys), Razorpay Checkout + `POST /payments/{orders,verify}`, Socket.IO live tracking, in-app `conversations` chat UI, SOS emergency flow, ratings, support tickets, notifications & Web Push token registration.
4. **Phase 7E — Driver Application Live Integration:**
   - Wire driver onboarding (`/drivers/onboard`), 3-step Supabase S3 document upload (`/documents/presign-upload` + `/confirm`), invitation token acceptance (`/invitations/:token/*`), vehicle management (`/vehicles`), journey creation & publishing (`/journeys` + `/publish`), booking request accept/reject/complete, GPS location telemetry (`/tracking/location`), in-app chat, SOS, and settlements (`/settlements/me`).
5. **Phase 7F — Agency Owner Dashboard (New Next.js App):**
   - Build separate `apps/agency-dashboard` covering Agency registration/verification, driver invitations & membership approval/suspension, fleet vehicles & driver assignment, agency journey oversight, bookings, agency commissions/payables/settlements, and tenant-isolated analytics (`X-Agency-Id`).
6. **Phase 7G — Platform Admin Dashboard (New Next.js App):**
   - Build separate `apps/platform-admin` implementing Phase 6 APIs with `PlatformPermission`-guarded views: platform overview, entity oversight & suspend/reactivate, verification queue (`/verification/cases/*`), moderation queue, support & SOS queues, finance-ops & reconciliation discrepancy resolution, security audit logs/alerts, feature flags, and ops metrics / failed BullMQ jobs.
7. **Phase 7H — Cross-App Security, Authorization Matrix & E2E Testing:**
   - Execute full authorization matrix tests (cross-user IDOR, cross-agency tenant isolation, platform-admin privilege denial, Razorpay webhook/verification authority) + real Playwright/integration verification across backend + 4 frontends.
8. **Phase 7I — Production Readiness & Final Phase 7 Report:**
   - Verify `format`, `typecheck`, `lint`, `test`, and `build` across backend and all frontend apps; produce `docs/PHASE_7_IMPLEMENTATION_REPORT.md`.
