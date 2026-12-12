# ISHAARA — Phase 7C API Contracts

**Phase:** 7C — Passenger & Driver Identity, Profile Restoration and Agency Invitation Workflows  
**Date:** 2026-12-12  
**Shared Contract Packages:** `@ishaara/shared-types`, `@ishaara/api-client`  
**Backend Base Prefix:** `http://localhost:3001/api/v1`

---

## 1. Shared Contract & Enum Alignment (`@ishaara/shared-types`)

All shared enums and DTO schemas were reconciled directly against `ishara-updated-backend/prisma/schema.prisma`, `src/modules/users/users.types.ts`, `src/modules/passengers/passengers.types.ts`, `src/modules/drivers/drivers.types.ts`, and `src/modules/driver-invitations/driver-invitations.types.ts`.

| Symbol                        | Phase 7C Contract                                                                                                                                                | Location                              |
| :---------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------ |
| `VerificationStatus`          | `'UNVERIFIED' \| 'PENDING' \| 'VERIFIED' \| 'REJECTED' \| 'SUSPENDED'`                                                                                           | `packages/shared-types/src/roles.ts`  |
| `DriverOnboardingStatus`      | `'NOT_STARTED' \| 'PROFILE_COMPLETED' \| 'DOCUMENTS_SUBMITTED' \| 'UNDER_REVIEW' \| 'APPROVED' \| 'REJECTED' \| 'SUSPENDED'`                                     | `packages/shared-types/src/roles.ts`  |
| `InvitationStatus`            | `'PENDING' \| 'ACCEPTED' \| 'REJECTED' \| 'EXPIRED' \| 'REVOKED'`                                                                                                | `packages/shared-types/src/roles.ts`  |
| `PassengerProfileDto`         | `isProfileCompleted: boolean`, `preferences: PassengerPreferencesDto \| null` (`campus`, `studentId`, `preferredLanguage`, `seatPreference`, `smsAlertsEnabled`) | `packages/shared-types/src/models.ts` |
| `DriverProfileDto`            | Includes `verificationStatus`, `workflowStatus`, `onboardingStatus`, `isPlatformApproved`, `rejectionReason`, `agencyAssociations[]`                             | `packages/shared-types/src/models.ts` |
| `DriverVerificationDto`       | `driverProfileId`, `workflowStatus`, `onboardingStatus`, `isPlatformApproved`, `rejectionReason`, `activeCaseId`, `documents[]`                                  | `packages/shared-types/src/models.ts` |
| `InvitationValidationDto`     | `valid`, `status`, `agencyId`, `agencyName`, `agencySlug`, `targetRole`, `expiresAt`                                                                             | `packages/shared-types/src/models.ts` |
| `AcceptInvitationResultDto`   | `invitationId`, `agencyId`, `membershipId`, `role`, `driverProfileId`, `alreadyAccepted`                                                                         | `packages/shared-types/src/models.ts` |
| `RejectInvitationResultDto`   | `invitationId`, `status`                                                                                                                                         | `packages/shared-types/src/models.ts` |
| `UserAgencyMembershipSummary` | `agencyId`, `agencyName`, `role`, `status`, `isActive?: boolean`                                                                                                 | `packages/shared-types/src/models.ts` |

Runtime Zod schemas exported from `@ishaara/shared-types` (`src/contracts.ts`) and enforced inside `@ishaara/api-client` (`src/resources.ts`):

- `userProfileSchema`
- `passengerProfileSchema`
- `driverProfileSchema`
- `driverVerificationSchema`
- `invitationValidationSchema`
- `acceptInvitationResultSchema`
- `rejectInvitationResultSchema`

---

## 2. Backend Endpoint Contracts

### 2.1 Session & User Identity

| Endpoint                                  | Auth                              | Request Payload                                                                | Success Response                                                                                                     | Client Method                               |
| :---------------------------------------- | :-------------------------------- | :----------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------- | :------------------------------------------ |
| `GET /api/v1/auth/get-session`            | Cookie (`credentials: 'include'`) | —                                                                              | `{ user, session } \| null`                                                                                          | `webApiClient.auth.getSession(signal)`      |
| `POST /api/v1/auth/phone-number/send-otp` | Rate-limited                      | `{ phoneNumber: string }`                                                      | `{ status, message }`                                                                                                | `webApiClient.auth.sendPhoneOtp(phone)`     |
| `POST /api/v1/auth/phone-number/verify`   | Rate-limited                      | `{ phoneNumber: string, code: string }`                                        | `{ status, token, user }`                                                                                            | `webApiClient.auth.verifyPhoneOtp(input)`   |
| `POST /api/v1/auth/sign-in/social`        | Public                            | `{ provider: 'google', callbackURL: string }`                                  | `{ url, redirect }`                                                                                                  | `webApiClient.auth.signInSocialGoogle(url)` |
| `POST /api/v1/auth/sign-out`              | Cookie                            | `{}`                                                                           | `{ success }`                                                                                                        | `webApiClient.auth.signOut()`               |
| `GET /api/v1/users/me`                    | `requireAuth`                     | —                                                                              | `UserProfileDto` (includes `agencyMemberships[]` with `status` & `isActive`, `platformRoles`, `platformPermissions`) | `webApiClient.users.getMe(signal)`          |
| `PATCH /api/v1/users/me`                  | `requireAuth`                     | `{ name?: string, image?: string \| null }` (`.strict()` rejects `globalRole`) | `UserProfileDto`                                                                                                     | `webApiClient.users.updateMe(input)`        |

### 2.2 Passenger Profile

| Endpoint                    | Auth          | Request Payload                                                                                                                                                                          | Success / Behavior                                                                                                                                                  | Client Method                             |
| :-------------------------- | :------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------- |
| `GET /api/v1/passengers/me` | `requireAuth` | —                                                                                                                                                                                        | Returns or initializes `PassengerProfileDto` (`isProfileCompleted`)                                                                                                 | `webApiClient.passengers.getMe(signal)`   |
| `PUT /api/v1/passengers/me` | `requireAuth` | `{ profilePhotoObjectKey?, emergencyContactName?, emergencyContactPhone?, preferences?: { preferredLanguage?, seatPreference?, smsAlertsEnabled?, campus?, studentId? } }` (`.strict()`) | Computes `isProfileCompleted = Boolean(mergedEmergencyName && mergedEmergencyPhone)`; rejects unowned `profilePhotoObjectKey` (`403`) or invalid/extra keys (`422`) | `webApiClient.passengers.updateMe(input)` |

### 2.3 Driver Onboarding & Verification

| Endpoint                              | Auth          | Request Payload                                                                                                            | Success / Error Behavior                                                                                                           | Client Method                                  |
| :------------------------------------ | :------------ | :------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------- |
| `GET /api/v1/drivers/me`              | `requireAuth` | —                                                                                                                          | Returns `DriverProfileDto` or `404 DRIVER_NOT_FOUND` when uninitialized                                                            | `webApiClient.drivers.getMe(signal)`           |
| `POST /api/v1/drivers/onboard`        | `requireAuth` | `{ driverCategory: 'INDIVIDUAL' \| 'AGENCY', licenceReference?, licenceExpiresAt?, profilePhotoObjectKey? }` (`.strict()`) | Upserts `DriverProfile`; sets `onboardingStatus: PROFILE_COMPLETED` when `licenceReference` present                                | `webApiClient.drivers.onboard(input)`          |
| `PATCH /api/v1/drivers/me`            | `requireAuth` | `{ licenceReference?, licenceExpiresAt?, profilePhotoObjectKey?, isAvailable? }` (`.strict()`)                             | Rejects `isAvailable: true` (`403 DRIVER_NOT_APPROVED`) unless platform or agency approved                                         | `webApiClient.drivers.updateMe(input)`         |
| `GET /api/v1/drivers/me/verification` | `requireAuth` | —                                                                                                                          | Returns `DriverVerificationDto` (`workflowStatus`, `onboardingStatus`, `rejectionReason`, `documents[]`) or `404 DRIVER_NOT_FOUND` | `webApiClient.drivers.getVerification(signal)` |

### 2.4 Agency Driver Invitations

| Endpoint                                 | Auth          | Request / Param          | Success / Error Codes                                                                                                                                                                   | Client Method                                      |
| :--------------------------------------- | :------------ | :----------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------- |
| `GET /api/v1/invitations/:token`         | Public        | `:token` (min length 16) | `InvitationValidationDto` (`200`); `404 INVITATION_NOT_FOUND`                                                                                                                           | `webApiClient.invitations.validate(token, signal)` |
| `POST /api/v1/invitations/:token/accept` | `requireAuth` | `:token`                 | `AcceptInvitationResultDto` (`200`); `403 INVITATION_IDENTITY_MISMATCH`, `404 INVITATION_NOT_FOUND`, `409 INVITATION_INACTIVE`, `409 INVITATION_ALREADY_USED`, `410 INVITATION_EXPIRED` | `webApiClient.invitations.accept(token)`           |
| `POST /api/v1/invitations/:token/reject` | `requireAuth` | `:token`                 | `RejectInvitationResultDto` (`200`); same identity & status protections                                                                                                                 | `webApiClient.invitations.reject(token)`           |
