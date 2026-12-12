# ISHAARA — Phase 7C Implementation Report

**Phase:** 7C — Passenger & Driver Identity, Profile Restoration and Agency Invitation Workflows  
**Date:** 2026-12-12  
**Status:** Verified & Complete (Phase 7D workflows intentionally untouched)

---

## 1. Executive Summary

Phase 7C connected the ISHAARA Passenger and Driver web application (`ishara-web-next`) to the authoritative Better Auth and Express 5 backend (`ishara-updated-backend`) through aligned contracts in `@ishaara/shared-types` and `@ishaara/api-client`. All client-side `localStorage` approval/session forgery paths and mock driver onboarding approvals were eliminated, role-aware route decisions were centralized into a pure server-authoritative state machine (`resolveUserRouteDecision`), passenger profile completion/editing was connected end-to-end, driver onboarding and restoration were wired to `/api/v1/drivers/*`, and the agency driver invitation token lifecycle was delivered on `/driver/invitations` and `/driver/invitations/[token]`.

---

## 2. Exact Files Created and Modified

### 2.1 Shared Packages

- `packages/shared-types/src/roles.ts` — Added `UNVERIFIED` to `VerificationStatus`, reconciled `DriverOnboardingStatus` (`NOT_STARTED | PROFILE_COMPLETED | DOCUMENTS_SUBMITTED | UNDER_REVIEW | APPROVED | REJECTED | SUSPENDED`), and added `InvitationStatus`.
- `packages/shared-types/src/models.ts` — Fixed `PassengerProfileDto` (`isProfileCompleted` replacing `profileCompleted`, plus `campus` and `studentId` preferences), added `verificationStatus` and `agencyAssociations` fields to `DriverProfileDto`, added `isActive?: boolean` to `UserAgencyMembershipSummary`, and added `DriverVerificationDto`, `InvitationValidationDto`, `AcceptInvitationResultDto`, and `RejectInvitationResultDto`.
- `packages/shared-types/src/contracts.ts` — Added Zod schemas for user, passenger, driver, verification, and invitation DTOs.
- `packages/shared-types/src/index.ts` — Re-exported `z` from `zod` for frontend validation parity.
- `packages/shared-types/src/__tests__/shared-types.test.ts` — Added Phase 7C schema validation tests.
- `packages/api-client/src/resources.ts` — Attached Zod `responseSchema` validation and Phase 7C invitation/driver/passenger DTO typing.
- `packages/api-client/src/__tests__/api-client.test.ts` — Added Phase 7C contract & Zod response parsing tests.

### 2.2 Unified Backend (`ishara-updated-backend`)

- `src/modules/passengers/passengers.schema.ts` — Extended `upsertPassengerProfileSchema.preferences` additively with optional `campus` and `studentId` while preserving `.strict()`.
- `src/modules/users/users.types.ts` & `src/modules/users/users.repository.ts` — Included `isActive` on `UserAgencyMembershipSummary` and exposed suspended/revoked memberships on `GET /api/v1/users/me` so frontend route guards detect restricted memberships without weakening backend active-only middleware.
- `src/tests/integration/phase7c-identity-onboarding.test.ts` — Added Supertest integration & security tests for passenger preference persistence, `.strict()` role tampering rejection (`422`), driver `404` restoration, `DRIVER_NOT_APPROVED` guard, and invitation recipient/revoked token enforcement.
- `src/tests/integration/postgres-phase7c-identity.test.ts` — Added `RUN_POSTGIS_TESTS=true` PostgreSQL integration test covering transactional passenger completion, driver onboarding, invitation validation/acceptance/idempotency, and suspended membership visibility.
- `docs/PHASE_7C_IMPLEMENTATION_PLAN.md`, `docs/PHASE_7C_API_CONTRACTS.md`, `docs/PHASE_7C_SECURITY_REVIEW.md`, `docs/PHASE_7C_TEST_REPORT.md`, `docs/PHASE_7C_IMPLEMENTATION_REPORT.md`.

### 2.3 Agency Dashboard Safety Alignment (`agency-dashboard`)

- `src/lib/agency-guard.ts` — Added explicit `membership.isActive !== false` check inside `evaluateAgencyPortalAccess` alongside `membership.status === 'ACTIVE'`.

### 2.4 Passenger & Driver Web Application (`ishara-web-next`)

- `src/config/routes.ts` — Added `APP_ROUTES.driver.invitations` and `APP_ROUTES.driver.invitationToken(token)`.
- `src/features/auth/utils/routeDecision.ts` — Added pure server-authoritative `resolveUserRouteDecision(...)` and `sanitizeInternalNextPath(...)`.
- `src/features/auth/services/authService.ts` — Removed dead `APP_CONFIG.authMode` mock branch; added `getServerSessionResult(...)` handling `'authenticated' | 'unauthenticated' | 'expired' | 'error'`, fetching `/auth/get-session`, `/users/me`, `/passengers/me`, and `/drivers/me` (`404`-safe); persisted `campus` and `studentId` cleanly.
- `src/features/auth/hooks/useAuthSession.tsx` — Added deduplicated in-flight server session hydration, explicit `sessionStatus`/`sessionError`, `user`, `passengerProfile`, and `driverProfile`.
- `src/features/auth/hooks/useAuthGuard.ts` & `src/components/auth/AuthRouteGate.tsx` — Updated guards to enforce `resolveUserRouteDecision(...)` with loading, network-retry, session-expired, incomplete-profile, driver-verification, and suspended-membership states.
- `src/features/auth/schemas/authSchemas.ts` — Added Zod validation for passenger profile setup/editing (`fullName`, `campus`, `studentId`, `emergencyContactName`, `emergencyContact`).
- `src/features/auth/components/LoginView.tsx`, `src/features/auth/components/VerifyOtpView.tsx`, `src/app/(auth)/login/page.tsx`, `src/features/driver-onboarding/screens/DriverLoginScreen.tsx`, `src/app/(driver)/driver/login/page.tsx` — Propagated sanitized `?next=` paths through Phone OTP and Google Sign-In; removed hardcoded `'9876543210'` phone default.
- `src/features/auth/components/SetupProfileView.tsx`, `src/features/passenger/screens/StudentProfileSetupScreen.tsx`, `src/features/passenger/components/PassengerProfileEditor.tsx`, `src/features/passenger/screens/StudentProfileScreen.tsx` — Wired passenger profile creation, refresh restoration, inline OTP verification, and profile editing to live `/users/me` and `/passengers/me` APIs without mock OTP text or client-only state.
- `src/features/driver-onboarding/types/index.ts`, `src/features/driver-onboarding/schemas/onboardingSchemas.ts`, `src/features/driver-onboarding/services/driverOnboardingService.ts`, `src/features/driver-onboarding/hooks/useDriverOnboarding.tsx` — Replaced mock driver onboarding & `localStorage` verification state with server-sourced `/drivers/me`, `/drivers/onboard`, `/drivers/me/verification`, `/vehicles`, and `/invitations/:token/*`.
- `src/features/driver-onboarding/screens/AgencyInvitationScreen.tsx`, `src/app/(driver)/driver/invitations/page.tsx`, `src/app/(driver)/driver/invitations/[token]/page.tsx`, `src/features/driver-onboarding/screens/AgencySelectionStep.tsx` — Implemented agency invitation token inspection, authenticated accept/decline flows, and raw token clearing.
- `src/features/driver-onboarding/screens/SessionRestorationScreen.tsx`, `src/features/driver-onboarding/screens/ApplicationStatusScreen.tsx`, `src/features/driver/dashboard/DriverDashboardView.tsx`, `src/features/trips/screens/CreateTripScreen.tsx`, `src/features/trips/screens/TripReadyScreen.tsx` — Wired live server restoration/refresh and enforced `requireApprovedDriver: true` (plus `requirePublishingPermission: true` for trip creation).
- Added test suites in `src/features/auth/utils/__tests__/routeDecision.test.ts`, `src/features/auth/schemas/__tests__/authSchemas.test.ts`, and `src/features/driver-onboarding/services/__tests__/driverOnboardingService.test.ts`, and expanded `src/features/auth/services/__tests__/authService.test.ts`.

---

## 3. Remaining Prerequisites Outside Phase 7C Scope

- **Phase 7D:** Ride discovery, booking lifecycle, Razorpay checkout, live GPS tracking, in-app chat, SOS, ratings, and support integration.
- **Phase 7E:** Driver/vehicle KYC document binary upload wiring via Supabase S3 presigned URLs (`/documents/presign-upload`, `/documents/:id/confirm`, `/drivers/me/documents`).
- **Live External Providers / Local PostGIS Test Container:** Live SMS OTP (`SMS_PROVIDER`), Google OAuth credentials, and `RUN_POSTGIS_TESTS=true` execution require environment credentials or a local Docker PostGIS database configured with test user credentials (`ishaara:test_password@localhost:5432/ishaara_test`).
