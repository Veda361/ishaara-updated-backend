# ISHAARA — Phase 7B Security Review

**Date:** 2026-12-12  
**Scope:** Backend Gap Authorization (`BG-1`–`BG-5`), Multi-Origin CORS & Better Auth Cookies, Client Session Authority, QA Override Removal, and Secret Isolation.

---

## 1. Security Remediations Executed (Decision 7)

### SR-1 — Eliminated `sessionStorage` Authentication Trust (`ishara-web-next`)

- **Previous Risk:** `AuthSessionProvider` (`useAuthSession.tsx`) read `window.sessionStorage['ishaara.auth.session.v1']` and allowed `useAuthGuard` to authorize protected routes from client-editable `step` and `role` values.
- **Remediation:**
  - Replaced `mockAuthAdapter` default wiring with `betterAuthService` (`GET /api/v1/auth/get-session` + `GET /api/v1/users/me` with `credentials: 'include'`).
  - Removed reading `step`/`profile` from `sessionStorage` and actively purges legacy `ishaara.auth.session.v1` keys on mount and logout.
  - Updated `AuthMethod` and `submitProfileSetup` so `globalRole` is **never** sent in profile update payloads (`PATCH /api/v1/users/me` accepts only `{ name?, image? }`).

### SR-2 — Disabled Passwordless Email Mock Bypass

- **Previous Risk:** `mockAuthAdapter.startEmailSignIn` allowed bypassing OTP with any valid email address.
- **Remediation:** `betterAuthService.startEmailSignIn` rejects passwordless mock login (`ok: false`), aligning with backend Better Auth (`emailAndPassword: { enabled: false }`).

### SR-3 — Removed Interactive QA Verification, Booking Failure, Payment & SOS Simulators

- Removed `setQaVerificationStatus`, `setQaAgencyMembershipStatus`, and the `Development QA Simulator` bars from `ApplicationStatusScreen.tsx`, `AgencyMembershipStatusScreen.tsx`, and `useDriverOnboarding.tsx`.
- Removed `Preview Gateway Outcome (Demo Adapter)` (`qaOutcome`) from `PaymentMethodScreen.tsx` and `simulateOutcome` from `usePassenger.tsx` and `passengerService.ts`.
- Removed `Preview Search States (Demo Adapter)` (`qaScenario`) and `Request Outcome Preview (Mock QA)` (`failureSimulation`) from `RideResultsScreen.tsx`, `RideDetailsScreen.tsx`, `usePassenger.tsx`, and `passengerService.ts`.
- Removed `Activate Demo SOS Workflow` button from `PassengerSosActiveScreen.tsx`.

### SR-4 — Fixed Phone Normalization Bug in Auth Input Pipeline

- Discovered via `authService.test.ts`: `normalizeIndianPhoneDigits` previously sliced the first 10 digits of `+91 91234 56789`, corrupting 12-digit inputs (`+91...`) into `9191234567`.
- Fixed `normalizeIndianPhoneDigits` in `ishara-web-next/src/features/auth/schemas/authSchemas.ts` to strip leading `91` (12-digit) or `0` (11-digit) prefixes cleanly.

---

## 2. Authorization Matrix & Tenant Isolation

| Resource / Endpoint                       | Required Identity                            | Server-Side Enforcement                              | Cross-Tenant / Escalation Protection                                                                                                                                |
| :---------------------------------------- | :------------------------------------------- | :--------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/v1/users/me`                    | Active Better Auth session                   | `requireAuth` + DB `AdminRoleAssignment` lookup      | Ignores `x-platform-role` or client headers; `platformRoles`/`platformPermissions` derived strictly from DB                                                         |
| `GET /api/v1/vehicles`                    | Driver or Agency member                      | `VehiclesService.listVehicles`                       | Without `agencyId`: requires own `driverProfileId`; with `agencyId`: non-members denied (`403`), `AGENCY_DRIVER` limited to active assignments                      |
| `GET /api/v1/journeys/agencies/:agencyId` | `AGENCY_OWNER` or `AGENCY_MANAGER`           | `createRequireAgencyContext`                         | `AGENCY_DRIVER` and outsiders receive `403`; query filtered strictly by `agencyId`                                                                                  |
| `GET /api/v1/payments/me`                 | Authenticated user                           | `PaymentsService.listMyPayments`                     | `where: { passengerUserId: actorUserId }`; prevents IDOR across other users' payments                                                                               |
| `GET /api/v1/agencies/:agencyId/drivers`  | `AGENCY_OWNER` or `AGENCY_MANAGER`           | `createRequireAgencyContext`                         | `AGENCY_DRIVER` and cross-tenant users denied (`403`)                                                                                                               |
| `agency-dashboard` Guard                  | Active `AGENCY_OWNER` / `AGENCY_MANAGER`     | `evaluateAgencyPortalAccess(user)` from `/users/me`  | Evaluates `agencyMemberships` returned by backend; rejects `REVOKED` / driver-only memberships                                                                      |
| `platform-admin` Guard                    | Active `PlatformRole` / `PlatformPermission` | `evaluatePlatformAdminAccess(user)` from `/users/me` | Evaluates server-derived `platformRoles` / `platformPermissions`; server re-enforces on every `/admin`, `/finance-ops`, `/ops`, `/analytics`, `/feature-flags` call |

---

## 3. Secrets & Environment Safety Checklist

- Confirmed `CORS_ALLOWED_ORIGINS` strictly lists `localhost` origins (`3000,3001,3002,3003,3004`) without wildcard `*`.
- Confirmed `NODE_ENV === 'production'` strictly rejects `MAPS_PROVIDER=mock-dev` in both `src/config/env.ts` and `DevMockMapsProvider`.
- Verified `.env.local` files in `ishara-web-next`, `agency-dashboard`, and `platform-admin` contain only `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_BASE_URL`, and `NEXT_PUBLIC_ENABLE_MOCK_AUTH=false` — zero private keys, DB URLs, Better Auth secrets, or Firebase admin credentials.
