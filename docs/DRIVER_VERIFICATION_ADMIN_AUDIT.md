# ISHAARA — Stage 1 Architecture Audit & Root-Cause Report: Driver Verification Management

**Date:** 2026-12-17  
**Status:** Stage 1 Complete — Awaiting review/approval before Stage 2 implementation  
**Scope Inspected:**

- `ishara-updated-backend`
- `ishara-web-next`
- `agency-dashboard`
- `platform-admin`
- `packages/shared-types`
- `packages/api-client`
- Development PostgreSQL (`neondb`, Neon)

---

## 1. Executive Summary — Why No Driver Requests Appear in Platform Admin

Inspection across all six workspaces and the live Neon PostgreSQL database identified **five interconnected root causes**:

1. **Zero Driver Applications Submitted in PostgreSQL (`verification_cases: 0`):**
   - Querying the development database (`neondb`) shows:
     - `driver_profiles`: `1`
     - `verification_cases`: `0`
     - `document_records`: `0`
     - `storage_objects`: `0`
     - `agencies`: `0`
     - `agency_drivers`: `0`
     - `vehicles`: `0`
   - The single existing driver row (`id: 5a90fb1a-ac42-412c-aeee-7e1a646003d3`, `Dev Kumar` / `devfacilitator011235@gmail.com`) is an `INDIVIDUAL` driver with `onboardingStatus: PROFILE_COMPLETED`, `workflowStatus: NOT_SUBMITTED`, `verificationStatus: UNVERIFIED`, `isPlatformApproved: false`, and no `VerificationCase` or `DocumentRecord` rows.

2. **`ishara-web-next` Driver Onboarding Does Not Upload Documents or Submit Verification Cases:**
   - In `ishara-web-next/src/features/driver-onboarding/services/driverOnboardingService.ts`, `uploadDocument()` explicitly returns a stubbed failure (`"Secure presigned document upload is scheduled for Phase 7E. You can submit your onboarding profile now without attaching files."`) and never calls `/api/v1/documents/presign-upload` + `/api/v1/documents/:storageObjectId/confirm`.
   - `submitOnboardingApplication()` in the same file only calls `webApiClient.users.updateMe(...)` and `webApiClient.drivers.onboard(...)` (`POST /api/v1/drivers/onboard`).
   - Backend `drivers.repository.ts` (`upsertOnboarding`) only sets `onboardingStatus = PROFILE_COMPLETED` and leaves `workflowStatus = NOT_SUBMITTED`, `verificationStatus = UNVERIFIED` without creating a `VerificationCase`. Only `POST /api/v1/drivers/me/documents` (`drivers.repository.ts` `submitDocument`) creates a `VerificationCase` (`PENDING_REVIEW`) and transitions `DriverProfile.workflowStatus` to `PENDING_REVIEW`. Because the frontend never uploads/submits documents (or a submission endpoint), drivers finish onboarding in `NOT_SUBMITTED` state.

3. **`platform-admin` Has No Driver Verification UI or API Wiring:**
   - `platform-admin/src/app` only renders `PlatformAdminAuthGate.tsx` -> `PlatformOperationalMapPanel.tsx` (Phase 6 SOS/Journeys map). There is no `/dashboard/verifications/drivers` route.
   - `packages/api-client/src/resources.ts` (`admin` namespace) only exposes `getOverview`, `listUsers`, `listAgencies`, `listJourneys`, and `listSos`. There are no client methods or shared DTOs for listing/filtering driver verification requests, reading case details, requesting document download URLs for review, or executing review actions (`start-review`, `approve`, `reject`, `request-resubmission`, `suspend`).

4. **RBAC Bug on Verification Case & Document Access (`isPlatformReviewer` vs `AdminRoleAssignment`):**
   - While verification mutation routes (`start-review`, `approve`, `reject`, `request-resubmission`, `suspend`) in `verification.routes.ts` use `requirePlatformReviewer` (which checks both `User.isPlatformReviewer` and `AdminRoleAssignment` permission `platform:verification:review`), `VerificationController.getDownloadUrl` and `VerificationController.getCase` pass only `req.auth.user.isPlatformReviewer` to `DocumentsService.createAuthorizedDownloadUrl` and `VerificationService.getCaseDetails`.
   - Provisioned `PLATFORM_ADMIN` accounts authenticated via `AdminRoleAssignment` (such as `devranjeetq@gmail.com`, where `isPlatformReviewer = false`) would receive `403` (`DOCUMENT_ACCESS_DENIED` / forbidden) when opening verification case details or driver document previews.

5. **Backend Admin Driver Query & Review Workflow Gaps:**
   - `GET /api/v1/admin/drivers` (`adminService.listDrivers`) queries raw `driverProfile` rows without filtering out unsubmitted `NOT_SUBMITTED` profiles, without search (`name`, `email`, `driverProfileId`), without `driverCategory` (`INDIVIDUAL` / `AGENCY`) filter, without sorting, without summary statistics, and without verification case ID, agency info, submission timestamp, or document counts (`submitted`, `missing`, `rejected`).
   - `VerificationService.transitionVerification` bulk-updates all `DocumentRecord` rows on a case (`updateMany`) instead of supporting per-document resubmission targeting (`Request Resubmission` for a specific document) and lacks required-document / eligibility enforcement prior to `APPROVED`.
   - Agency-associated drivers follow `AgencyInvitation` -> `AgencyMembership` + `DriverProfile` (`driverCategory: AGENCY`) + `AgencyDriver` (`approvalStatus: PENDING`) + `agencyMembersService.reviewAgencyDriver` (agency-level review), and still rely on `DriverProfile` / `VerificationCase` for platform-level review (`isPlatformApproved`, `workflowStatus`). No unified Platform Admin verification detail view connects `DriverProfile`, `AgencyDriver`/`Agency`, `VerificationCase`, `DocumentRecord`, `Vehicle`, and `VerificationReviewHistory`.

---

## 2. Traced End-to-End Architecture

### 2.1 Existing PostgreSQL Models (`ishara-updated-backend/prisma/schema.prisma`)

- `users` (`User`): `id`, `name`, `email`, `phoneNumber`, `globalRole`, `accountStatus`, `isActive`, `isPlatformReviewer`, `deletedAt`
- `driver_profiles` (`DriverProfile`): `id`, `userId`, `driverCategory` (`INDIVIDUAL` | `AGENCY`), `licenceReference`, `licenceExpiresAt`, `profilePhotoObjectKey`, `verificationStatus` (`UNVERIFIED` | `PENDING` | `APPROVED` | `REJECTED`), `isPlatformApproved`, `workflowStatus` (`NOT_SUBMITTED` | `PENDING_REVIEW` | `UNDER_REVIEW` | `APPROVED` | `REJECTED` | `RESUBMISSION_REQUIRED` | `SUSPENDED`), `onboardingStatus` (`NOT_STARTED` | `PROFILE_COMPLETED` | `DOCUMENTS_SUBMITTED` | `VERIFIED` | `REJECTED`), `rejectionReason`, `approvedAt`
- `agencies` (`Agency`) & `agency_drivers` (`AgencyDriver`): `agencyId`, `driverProfileId`, `approvalStatus`, `onboardingStatus`, `canPublishJourneys`, `reviewedByUserId`, `reviewedAt`, `rejectionReason`, `isActive`
- `storage_objects` (`StorageObject`): `id`, `ownerUserId`, `bucket`, `objectKey`, `mimeType`, `fileExtension`, `sizeBytes`, `uploadStatus` (`PENDING` | `UPLOADED` | `FAILED` | `DELETED`) (`STORAGE_PROVIDER=supabase` in backend `.env`)
- `verification_cases` (`VerificationCase`): `id`, `ownerType` (`DRIVER` | `AGENCY` | `VEHICLE`), `driverProfileId`, `agencyId`, `vehicleId`, `status` (`WorkflowVerificationStatus`), `submittedByUserId`, `submittedAt`, `reviewerId`, `reviewedAt`, `rejectionReason`, `resubmissionNotes`
- `document_records` (`DocumentRecord`): `id`, `verificationCaseId`, `ownerType`, `ownerUserId`, `driverProfileId`, `agencyId`, `vehicleId`, `documentType` (`IDENTITY_CARD`, `DRIVING_LICENCE`, `DRIVER_BADGE`, `VEHICLE_REGISTRATION`, `VEHICLE_INSURANCE`, `VEHICLE_PERMIT`, `VEHICLE_FITNESS`, `AGENCY_REGISTRATION`, `AGENCY_TAX_ID`, `AGENCY_OPERATOR_LICENSE`), `storageObjectId`, `documentNumberHash`, `expiresAt`, `status`, `rejectionReason`
- `verification_review_history` (`VerificationReviewHistory`): `id`, `verificationCaseId`, `fromStatus`, `toStatus`, `actorUserId`, `reason`, `notes`, `createdAt`

### 2.2 Driver Onboarding & Submission Flow (`ishara-web-next` -> Backend)

1. **Registration / Auth:** Driver signs in via OTP (`globalRole: DRIVER_CONDUCTOR` or agency invitation flow).
2. **Profile Onboarding (`POST /api/v1/drivers/onboard`):** Creates/updates `DriverProfile` (`driverCategory: INDIVIDUAL | AGENCY`, `onboardingStatus: PROFILE_COMPLETED`, `workflowStatus: NOT_SUBMITTED`, `verificationStatus: UNVERIFIED`). Does **not** create `VerificationCase`.
3. **Document Presign & Confirm (`/api/v1/documents/presign-upload` & `/:storageObjectId/confirm`):** Backend routes already exist with Supabase storage support, size/MIME/extension checks, and magic-byte validation on confirm (`STORAGE_PROVIDER=supabase`). **Gap:** `ishara-web-next` `driverOnboardingService.uploadDocument()` is currently stubbed and never calls them.
4. **Document Submission (`POST /api/v1/drivers/me/documents`):** Backend validates uploaded `StorageObject`, creates/resets `VerificationCase` (`PENDING_REVIEW`), creates `DocumentRecord`, sets `DriverProfile.workflowStatus = PENDING_REVIEW`, `DriverProfile.onboardingStatus = DOCUMENTS_SUBMITTED`, and records `VerificationReviewHistory` / audit log.
5. **Agency Association (`POST /api/v1/invitations/accept` & `agency-members`):** Creates `AgencyMembership` (`AGENCY_DRIVER`), `DriverProfile` (`driverCategory: AGENCY`), and `AgencyDriver` (`approvalStatus: PENDING`). Agency owners/managers review within agency (`POST /api/v1/agencies/:agencyId/drivers/:driverProfileId/review`), while Platform Admin performs platform-level verification on `DriverProfile` / `VerificationCase`.

### 2.3 Platform Admin Auth & Permissions

- `PLATFORM_ADMIN` role in `src/auth/permissions/platform-permissions.ts` includes `platform:overview:read`, `platform:drivers:read`, `platform:agencies:read`, `platform:vehicles:read`, and `platform:verification:review`.
- `devranjeetq@gmail.com` is an active `PLATFORM_ADMIN` (`AdminRoleAssignment`) with `isPlatformReviewer: false`.
- `requirePlatformReviewer` checks `User.isPlatformReviewer` OR `platform:verification:review` permission, whereas `VerificationController.getCase` and `VerificationController.getDownloadUrl` check `req.auth.user.isPlatformReviewer` only (bug).

---

## 3. Staged Implementation Plan (Stages 2–6)

### Stage 2: Backend Verification Queries, Endpoints & RBAC (`ishara-updated-backend`)

1. **Fix RBAC on `GET /api/v1/verification/cases/:caseId` and `GET /api/v1/documents/:storageObjectId/download-url`:**
   - Resolve `AdminRoleAssignment` permissions (`platform:verification:review`, `platform:drivers:read`) in `VerificationController` / middleware so any authorized Platform Admin/Reviewer can inspect cases and generate short-lived presigned download URLs without needing legacy `User.isPlatformReviewer = true`.
2. **Complete Platform Admin Driver Verification Endpoints (under `/api/v1/admin/verifications/drivers` & enhance `/api/v1/admin/drivers`):**
   - **Paginated List + Summary (`GET /api/v1/admin/verifications/drivers`):**
     - Returns real PostgreSQL-derived summary counts (`total`, `pendingReview`, `underReview`, `approved`, `rejected`, `resubmissionRequired`) and paginated items with `driverProfileId`, `userId`, `caseId`, `fullName`, `email`, `maskedPhoneNumber`, `profileImage` (presigned/object key), `driverType` (`INDIVIDUAL` | `AGENCY`), `agencyId`, `agencyName`, `agencyApprovalStatus`, `submittedAt`, `workflowStatus`, `onboardingStatus`, `verificationStatus`, `isPlatformApproved`, `submittedDocumentCount`, `requiredDocumentCount`, `missingDocumentCount`, `rejectedDocumentCount`.
     - Only includes drivers who have submitted an application (`VerificationCase` exists or `workflowStatus !== 'NOT_SUBMITTED'`), never fabricating pending records for unsubmitted drafts.
     - Supports `page`, `limit`, `search` (name, email, driverProfileId), `status` (`WorkflowVerificationStatus`), `driverType` (`INDIVIDUAL` | `AGENCY`), and `sortOrder` (`asc` | `desc` on `submittedAt`).
   - **Detail Endpoint (`GET /api/v1/admin/verifications/drivers/:driverProfileId`):**
     - Returns complete driver profile, masked contact info, driver type, agency association + agency review status, active `VerificationCase`, all `DocumentRecord` items with secure temporary download URL capability (or existing `GET /api/v1/documents/:storageObjectId/download-url` access), vehicle info & vehicle documents (owner/assigned vehicles), application history / timeline (`VerificationReviewHistory`), rejection reasons, and resubmission notes.
   - **Review Actions & Eligibility / Document Checks:**
     - Enhance `VerificationService` (`approve`, `reject`, `request-resubmission`, `start-review`) and expose clean admin/verification endpoints:
       - **Approve:** Validate state transition, enforce required driver identity/licence documents exist (`DocumentRecord` present & uploaded), use atomic Prisma transaction to update `VerificationCase`, `DocumentRecord`s, `DriverProfile` (`isPlatformApproved: true`, `verificationStatus: APPROVED`, `workflowStatus: APPROVED`, `onboardingStatus: VERIFIED`, `approvedAt`), upgrade `INDIVIDUAL` user `globalRole` to `INDIVIDUAL_DRIVER`, record immutable `VerificationReviewHistory` + `AuditLog`, and enqueue notification (`EMAIL` + in-app notification).
       - **Reject:** Require mandatory non-empty `reason`; persist `rejectionReason` on `VerificationCase`, `DocumentRecord`, `DriverProfile`; prevent duplicate transitions; record history, audit log, and notification.
       - **Request Resubmission:** Support optional/targeted `documentIds?: string[]` (specific documents needing correction) plus mandatory `reason`/`instructions`; mark targeted documents as `RESUBMISSION_REQUIRED` (or all if omitted), update `VerificationCase` and `DriverProfile`, record `VerificationReviewHistory` + `AuditLog`, and enqueue notification.
3. **Wire Real Document Upload & Application Submission in `ishara-web-next`:**
   - Replace stubbed `uploadDocument()` in `driverOnboardingService.ts` with real `documents.presignUpload` -> HTTP `PUT` binary upload -> `documents.confirmUpload`, storing returned `storageObjectId`.
   - Submit confirmed documents via `drivers.submitDocument` (`POST /api/v1/drivers/me/documents`) when submitting onboarding so real driver applications from `ishara-web-next` create `StorageObject`, `DocumentRecord`, and `VerificationCase` (`PENDING_REVIEW`) rows in PostgreSQL.
   - Note on existing `NOT_SUBMITTED` row (`devfacilitator011235@gmail.com`): keep as `NOT_SUBMITTED` (do not invent fake submission), and ensure `ishara-web-next` lets `PROFILE_COMPLETED` / `NOT_SUBMITTED` drivers resume and upload/submit their documents cleanly.

### Stage 3: Shared Contracts & API Client (`packages/shared-types`, `packages/api-client`)

- Add shared Zod schemas / TypeScript DTOs in `packages/shared-types`:
  - `AdminDriverVerificationSummaryDto`, `AdminDriverVerificationListItemDto`, `AdminDriverVerificationDetailDto`, `AdminDriverVerificationQuery`, `RequestResubmissionInput`.
- Add `platformAdmin` verification methods and update `documents` / `verification` methods in `packages/api-client/src/resources.ts`.

### Stage 4 & Stage 5: Platform Admin Dashboard, Review Controls, Audit History & Notifications (`platform-admin`)

- Add navigation from `PlatformAdminAuthGate` / shared dashboard shell to `/dashboard/verifications/drivers` and `/dashboard/verifications/drivers/[driverProfileId]` (or slide-over review drawer + dedicated route).
- Build `/dashboard/verifications/drivers`:
  - Database-derived summary cards (`Total`, `Pending Review`, `Under Review`, `Approved`, `Rejected`, `Resubmission Requested`).
  - Search, status filter, driver-type (`INDIVIDUAL` / `AGENCY`) filter, sort toggle, pagination, loading skeleton, empty state, error state, refresh action.
- Build Review Details & Controls:
  - Driver profile, masked phone, category & agency review state, vehicle info & vehicle documents, document cards with secure presigned preview/download via `documents.getDownloadUrl`, immutable timeline (`VerificationReviewHistory`).
  - **Approve** (confirmation dialog, server-validated eligibility, no optimistic mutation before server 200), **Reject** (mandatory reason + confirmation), **Request Resubmission** (document selector + mandatory instructions).

### Stage 6: Integration Tests & Live PostgreSQL Verification

- Backend unit/integration tests covering all scenarios in Section 9 (pending individual & agency drivers, unsubmitted exclusion, search/filter/pagination, RBAC 403 vs authorized admin, protected document URL access, approve/reject/resubmission validations, duplicate transitions, audit history, agency tenant isolation).
- Shared packages typecheck/build, backend format/typecheck/lint/tests, `platform-admin` typecheck/lint/build.
- End-to-end verification against live Neon PostgreSQL and running backend + `platform-admin` servers (preserving existing login and auth flows).
