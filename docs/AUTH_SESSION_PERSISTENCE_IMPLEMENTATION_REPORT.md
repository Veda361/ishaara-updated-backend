# ISHAARA — Auth Session, Profile Restoration & Storage Persistence Implementation Report

## 1. Root Causes Identified

Documented in detail in [AUTH_SESSION_PERSISTENCE_AUDIT.md](./AUTH_SESSION_PERSISTENCE_AUDIT.md). Summary of verified causes:

1. **Unconditional onboarding redirects after login (`ishara-web-next`):** Phone OTP login defaults and setup screens could push already-completed Student/Passenger or Driver users toward registration/onboarding instead of resolving server profile & verification state first.
2. **Stale in-memory / `sessionStorage` cross-account bleed (`ishara-web-next`):** Shared browser storage keys for Driver Ops and Trips (`ishara.driverOps.v1`, `ishara.trips.v1`) and unreset provider state risked mixing cached data when switching between Student and Driver accounts on the same browser.
3. **Google OAuth account selection reuse:** Better Auth Google OAuth configuration did not pass `prompt: 'select_account'`, encouraging silent reuse of the previous browser Google session instead of letting users pick between Student and Driver accounts.
4. **Driver dashboard race before hydration:** `DriverDashboardView` evaluated `canAccessDriverDashboard` before `driverHydrated` completed loading backend driver & verification data.
5. **Document & storage draft gaps:**
   - Frontend UI only saw linked `DocumentRecord`s and lacked a user-scoped endpoint to list uploaded-but-unsubmitted `StorageObject` drafts or fetch original file sizes/MIME types on reload (`"UPLOADED (Demo)"` labels in `DocumentUploader.tsx`).
   - Presigned download URLs expired cleanly in Supabase, but UI lacked a fresh re-signing viewer trigger (`getDocumentDownloadUrl`).
   - `enqueueOrphanedDocumentCleanup` used a 30-minute delay without preserving active `UPLOADED` drafts or profile photo keys (`driverProfile.profilePhotoObjectKey`, `passengerProfile.profilePhotoObjectKey`).
   - **Caught during Stage 9 E2E:** `buildControlledObjectKey` prefixes keys with `private/${scope}/...`, so `listOwnedUploadedObjects` needed to match both `private/${scope}/` and `${scope}/`.
6. **Backend anti-downgrade & concurrency gaps:**
   - Re-calling `/api/v1/drivers/onboard` or `/api/v1/drivers/me/documents` after approval needed explicit guards preserving `APPROVED` status and locking `driverCategory`.
   - Concurrent `submitDocument` requests for the same driver needed row-level locking (`FOR UPDATE`) to prevent duplicate `VerificationCase` creation.
7. **Agency & Platform Admin auth gate error distinction:** Initial backend/network errors while checking session could fall back directly to the login form without surfacing a distinct `error` + Retry state.

## 2. Implemented Changes

### Backend (`ishara-updated-backend`)

- `src/auth/better-auth.ts`: Added `prompt: 'select_account'` under `socialProviders.google`.
- `src/modules/drivers/drivers.repository.ts`:
  - Locked `driverCategory` once created (`ConflictError` `DRIVER_CATEGORY_LOCKED`) and preserved `APPROVED` / `UNDER_REVIEW` / `PENDING_REVIEW` / `DOCUMENTS_SUBMITTED` statuses in `upsertOnboarding`.
  - Added row lock (`SELECT id FROM driver_profiles WHERE id = ... FOR UPDATE`) in `submitDocument` and rejected submissions once driver or verification case is `APPROVED` (`ConflictError` `DRIVER_ALREADY_APPROVED`).
- `src/modules/verification/` (`verification.schema.ts`, `verification.types.ts`, `documents.service.ts`, `verification.controller.ts`, `verification.routes.ts`):
  - Added `GET /api/v1/documents/mine` (`listMyDocumentsQuerySchema`, `listOwnedUploadedObjects` scoped strictly to `ownerUserId = req.auth.user.id` and `StorageUploadStatus.UPLOADED`, matching `private/${scope}/` and `${scope}/`).
- `src/shared/contracts/openapi.ts`: Registered `GET /documents/mine`.
- `src/jobs/producers/phase2-jobs.ts` & `src/jobs/workers/phase2-workers.ts`: Changed cleanup enqueue delay to 24h and preserved any object referenced by `documentRecord`, `driverProfile.profilePhotoObjectKey`, or `passengerProfile.profilePhotoObjectKey`, plus `UPLOADED` unlinked drafts under 7 days and `PENDING_UPLOAD` under 24h.

### Shared Packages

- `packages/shared-types/src/models.ts` & `packages/shared-types/src/contracts.ts`: Added `OwnedStorageDocumentDto` and `ownedStorageDocumentSchema`.
- `packages/api-client/src/resources.ts`: Added `documents.listMine`.

### Frontends (`ishara-web-next`, `agency-dashboard`, `platform-admin`)

- `ishara-web-next`:
  - `AccountSelection.tsx`, `LoginView.tsx`, `VerifyOtpView.tsx`, `DriverLoginScreen.tsx`, `StudentProfileSetupScreen.tsx`, `SetupProfileView.tsx`: Restored active Better Auth sessions cleanly, auto-redirected completed Passengers and initialized/approved Drivers to their proper portals, added explicit Sign Out / Switch Account controls, and removed mock account cards / hardcoded setup redirects.
  - `driverOnboardingService.ts`, `useDriverOnboarding.tsx`, `DriverDashboardView.tsx`, `DocumentUploader.tsx`, `DriverProfileSubScreens.tsx`: Hydrated submitted + unsubmitted uploaded storage metadata via `documents.listMine`, added fresh presigned **View File** URL loading via `getDocumentDownloadUrl`, guarded dashboard access on `driverHydrated`, and reset state whenever `activeUserIdRef` changes.
  - `usePassenger.tsx`, `useDriverOps.tsx`, `useTripCreation.tsx`: Cleared transient state on account switch and scoped `sessionStorage` caches by `userId`.
- `agency-dashboard/src/components/AgencyAuthGate.tsx` & `platform-admin/src/components/PlatformAdminAuthGate.tsx`: Added explicit `initializing | authenticated | unauthenticated | expired | error` states with **Retry Session Check** recovery on backend errors.

## 3. Automated Tests & Stage 9 End-to-End Verification

- **Stage 9 Real E2E (`stage9-e2e.ts` against Neon PostgreSQL + Supabase Storage `ishara2-private-files` + Redis + Express `createApp()`):**
  - Read-only check confirmed existing real accounts intact: Passenger `0cbe47a3` (`isProfileCompleted: true`), Passenger+Driver `0cad675a` (`PROFILE_COMPLETED`/`NOT_SUBMITTED`), Approved Driver `dbd1e0c8` (`APPROVED`/`VERIFIED`, `isPlatformApproved: true`, `caseStatus: APPROVED`, all 3 uploaded objects `exists: true` in Supabase S3).
  - End-to-end HTTP + server-restart roundtrip confirmed: Better Auth persistent sessions, `PUT /api/v1/passengers/me`, `POST /api/v1/drivers/onboard`, `POST /api/v1/documents/presign-upload` -> Supabase S3 PUT -> `confirm` -> `submit`, DB approval preserved across backend restart, `GET /api/v1/documents/mine?scope=drivers` restored uploaded record (`restoredOwnedDocCount: 1`), `GET /api/v1/documents/:id/download-url` returned working signed URL whose bytes matched original PNG (`restoredDocBytesMatch: true`), Student access to Driver objects denied (`403`), and post-approval document tampering blocked (`403` / `409`). All temporary E2E test records and objects were cleaned up.

