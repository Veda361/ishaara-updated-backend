# ISHAARA — Stage 1 Root-Cause Audit: Auth, Session Persistence, Profile Restoration & Storage Reliability

## 1. Live Database & Storage Snapshot (Read-Only Inspection)

Inspected Neon PostgreSQL (`users`, `sessions`, `accounts`, `passenger_profiles`, `driver_profiles`, `verification_cases`, `document_records`, `storage_objects`) and Supabase S3-compatible bucket (`ishara2-private-files`):

- **Existing persisted Google-linked users are intact in PostgreSQL:**
  - `0cbe47a3`: `globalRole = PASSENGER`, `emailVerified = true`, `accounts = [google]`, `passengerProfile.isProfileCompleted = true`.
  - `0cad675a`: `globalRole = PASSENGER`, `emailVerified = true`, `accounts = [google]`, `passengerProfile.isProfileCompleted = true`, plus `driverProfile` (`5a90fb1a`, `INDIVIDUAL`, `onboardingStatus = PROFILE_COMPLETED`, `workflowStatus = NOT_SUBMITTED`, `verificationStatus = UNVERIFIED`).
  - `dbd1e0c8`: `globalRole = INDIVIDUAL_DRIVER`, `emailVerified = true`, `accounts = [google]`, `passengerProfile.isProfileCompleted = true`, plus `driverProfile` (`06c73c76`, `INDIVIDUAL`, `onboardingStatus = APPROVED`, `workflowStatus = APPROVED`, `verificationStatus = VERIFIED`, `isPlatformApproved = true`), `verificationCase` (`05b4b415`, `APPROVED`), and 3 `APPROVED` `document_records` (`DRIVING_LICENCE`, `IDENTITY_CARD`, `DRIVER_BADGE`).
- **Existing Supabase S3 objects for the approved driver are intact:**
  - `5f0f265d` (`image/png`, `2,822,228` bytes): `uploadStatus = UPLOADED`, verified present in Supabase bucket.
  - `6476c8a5` (`image/jpeg`, `79,988` bytes): `uploadStatus = UPLOADED`, verified present in Supabase bucket.
  - `8f613c6f` (`image/png`, `2,070,260` bytes): `uploadStatus = UPLOADED`, verified present in Supabase bucket.
  - Earlier unsubmitted `storage_objects` (`6aeccc6e`, `3fdd7992`) are marked `DELETED`.

**Conclusion:** The backend database and Supabase bucket already persisted the Student profile, the Driver profile, the `APPROVED` verification decision, and all 3 documents — existing accounts are being treated as new/incomplete because of **routing, session-restoration, hydration-race, OAuth multi-account selection, backend overwrite-guard, and document-retrieval gaps**.

---

## 2. Exact Root Causes Identified

### RC-1 — Public Home & Account Selection Use Hardcoded Mock Accounts Instead of Active Better Auth Session

- `ishara-web-next/src/app/(public)/auth/select-account/page.tsx` passes hardcoded `MOCK_LINKED_ACCOUNTS` to `AccountSelection`.
- `WelcomeHero` links directly to `/auth/select-account` without checking `useAuthSession()`.
- Selecting an account routes blindly to `/login` or `/driver/login` even when a valid Better Auth session is already restored.

### RC-2 — Google OAuth Silently Reuses Default Browser Account & Login Views Lack Session Restoration / Email Clarity

- `ishara-updated-backend/src/auth/better-auth.ts` configures `socialProviders.google` without `prompt: 'select_account'`. Signing into a Passenger Google account and later clicking **"Continue with Google"** on `/driver/login` (or vice-versa) silently re-authenticates the active browser Google session instead of letting the user choose between their Passenger and Driver Google accounts.
- `LoginView.tsx` and `DriverLoginScreen.tsx` do not handle already-authenticated sessions (`sessionStatus === 'authenticated'`) cleanly (auto-restoring when roles match or guiding explicit account switching when switching portals/emails).
- `DriverLoginScreen.tsx` displays an `"Email"` tab that calls `authService.startEmailSignIn()`, which always fails because passwordless email sign-in is disabled (`Google Sign-In` is the email identity provider).

### RC-3 — Phone OTP & Setup Screens Push Returning Completed Passengers Back to Registration

- `LoginView.tsx` sets `postOtpRoute: APP_ROUTES.passenger.setupProfile` unconditionally for Passenger OTP login.
- `VerifyOtpView.tsx` redirects to `state.postOtpRoute` before checking `res.data.serverSession?.profileComplete`.
- `StudentProfileSetupScreen.tsx` (`/passenger/setup-profile`) and `SetupProfileView.tsx` (`/setup-profile`) never redirect users whose `passengerProfile.isProfileCompleted` (or completed driver onboarding) is already `true` on the server.

### RC-4 — `DriverDashboardView` Races `DriverOnboardingProvider` Hydration & Locks Out Approved Drivers

- `DriverDashboardView.tsx` reads `const { data } = useDriverOnboarding()` without checking `hydrated`.
- While `DriverOnboardingProvider` is still fetching `/drivers/me`, `/drivers/me/verification`, and `/vehicles` asynchronously after `AuthSessionProvider` completes, `data` still holds `INITIAL_DATA` (`applicationStatus: 'DRAFT'`), causing `canAccessDriverDashboard(data)` to fail and render **"ONBOARDING INCOMPLETE / Dashboard Access Locked → Continue to Required Step (`/driver/onboarding`)"** for an approved driver.
- `DriverDetailsStep`, `DriverDocumentsScreen`, and `DriverVehicleScreen` likewise omit `hydrated` guards.

### RC-5 — Missing Backend Guards Against Overwriting Approved/Submitted Driver Records & Concurrent Cases

- `drivers.repository.ts` `upsertOnboarding()` permits overwriting `driverCategory` even when the existing `DriverProfile` is already `APPROVED` or `UNDER_REVIEW`/`PENDING_REVIEW`.
- `drivers.repository.ts` `submitDocument()` unconditionally sets `onboardingStatus = DOCUMENTS_SUBMITTED`, `workflowStatus = PENDING_REVIEW`, `verificationStatus = PENDING` on `driverProfile`, which would downgrade an already `APPROVED` driver if invoked after approval.
- `submitDocument()` lacks an explicit check preventing new unrequested mutations when the latest verification case is already `APPROVED` (unless submitting a distinct supplementary/renewal flow blocked cleanly or handled safely) and lacks duplicate-case concurrency protection.

### RC-6 — Incomplete Document Storage Persistence & Retrieval on Frontend

- `DriverDocumentsScreen` (`DriverProfileSubScreens.tsx`) omits `hydrated` wait, displays `"UPLOADED (Demo)"`, never requests fresh authorized presigned download URLs (`GET /api/v1/documents/:id/download-url`), and links `"Manage Documents"` to `/driver/onboarding` (which bounces approved drivers to `/driver/status`).
- `DriverOnboardingService.fetchDriverState()` only inspects `verification.documents` (`DocumentRecord`), ignoring `StorageObject` rows that are already `UPLOADED` in Supabase/PostgreSQL awaiting final submission — causing unsubmitted uploads to disappear after a browser refresh.
- `DocumentUploader.tsx` has no action to open/download already-submitted server documents via fresh presigned download URLs.
- Backend `GET /api/v1/documents/mine` capability (or unlinked uploaded draft objects) is missing for listing authenticated user's uploaded onboarding objects across reloads.

### RC-7 — Cross-Account Client State Contamination in Browser Storage

- `PassengerProvider`, `DriverOpsProvider`, and `TripsProvider` keep client-side session caches (`sessionStorage`) across login/account switches (`ishaara.driver.ops.v1`, `ishaara.driver.trips.session.v1`, `favoriteRideIds`, `cachedRidesById`) without clearing/scoping by authenticated `user.id`.

### RC-8 — Agency & Platform Admin Error State Consistency

- `AgencyAuthGate.tsx` and `PlatformAdminAuthGate.tsx` fall back to login UI on transient network/5xx session verification errors without offering a dedicated `ERROR` + Retry Session state separated from `UNAUTHENTICATED` / `EXPIRED`.
