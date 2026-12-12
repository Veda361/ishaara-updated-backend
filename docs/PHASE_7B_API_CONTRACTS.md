# ISHAARA — Phase 7B API Contracts & Backend Additions

**Date:** 2026-12-12  
**Base URL:** `http://localhost:3001/api/v1`  
**OpenAPI Spec:** `src/shared/contracts/openapi.ts` (`version: '0.6.0'`, `/api/v1/openapi.json`)

---

## 1. Endpoints Added or Updated (`BG-1` through `BG-5`)

### BG-1 — Server-Derived Platform Roles & Permissions on User Identity

- **Endpoint:** `GET /api/v1/users/me` (and `PATCH /api/v1/users/me`)
- **Auth:** Required (`requireAuth` Better Auth session)
- **Behavior:** Queries `UsersRepository.findProfileById` and resolves `resolvePlatformAuthForUser()` strictly on the server from `AdminRoleAssignment` and `user.isPlatformReviewer`.
- **Added Response Fields inside `data`:**
  - `isPlatformReviewer: boolean`
  - `platformRoles: PlatformRole[]` (`PLATFORM_ADMIN | PLATFORM_REVIEWER | SUPPORT_AGENT | FINANCE_OPERATOR | SECURITY_OPERATOR`)
  - `platformPermissions: PlatformPermission[]`

### BG-2 — Scoped Vehicle Listing

- **Endpoint:** `GET /api/v1/vehicles`
- **Auth:** Required (`requireAuth`)
- **Query Params (Zod `listVehiclesQuerySchema`):**
  - `agencyId?: uuid`
  - `verificationStatus?: WorkflowVerificationStatus`
  - `operationalStatus?: 'INACTIVE' | 'ACTIVE' | 'MAINTENANCE'`
  - `page?: number` (default `1`)
  - `limit?: number` (default `20`, max `100`)
- **Authorization Rules:**
  - When `agencyId` is provided: verifies active agency membership (`isAgencyMember`). `AGENCY_OWNER` and `AGENCY_MANAGER` receive all agency vehicles; `AGENCY_DRIVER` receives only vehicles actively assigned to their `driverProfileId`. Non-members receive `403`.
  - When `agencyId` is omitted: requires an initialized `driverProfileId` (`findDriverProfileIdByUserId`) and lists vehicles owned by or actively assigned to that driver (`403` `VEHICLE_LIST_ACCESS_DENIED` otherwise).

### BG-3 — Tenant-Isolated Agency Journey Listing

- **Endpoint:** `GET /api/v1/journeys/agencies/:agencyId`
- **Auth:** Required (`requireAuth` + `createRequireAgencyContext([AGENCY_OWNER, AGENCY_MANAGER])`)
- **Params / Query (Zod `agencyIdParamsSchema`, `listAgencyJourneysQuerySchema`):**
  - `agencyId: uuid`
  - `status?: JourneyStatus`
  - `driverProfileId?: uuid`
  - `page?: number`, `limit?: number`
- **Authorization Rules:** Non-members and `AGENCY_DRIVER` members receive `403`. Queries strictly filter `where: { agencyId }`.

### BG-4 — User-Scoped Payment History

- **Endpoint:** `GET /api/v1/payments/me`
- **Auth:** Required (`requireAuth`)
- **Query Params (Zod `listMyPaymentsQuerySchema`):**
  - `status?: PaymentStatus`
  - `page?: number`, `limit?: number`
- **Authorization Rules:** Strictly scoped server-side to `where: { passengerUserId: req.auth.user.id }`. Read-only; preserves all double-entry ledger and settlement invariants.

### BG-5 — Agency Membership & Driver Roster Audit

- **Audit Finding:** `GET /api/v1/users/me` + `GET /api/v1/agencies/:agencyId` already expose active agency summaries and details (no duplicate `GET /agencies/me` needed). However, `GET /api/v1/agencies/:agencyId/members` did not return `driverProfileId` or driver onboarding/approval fields required by `PATCH /agencies/:agencyId/drivers/:driverProfileId/approval` and `POST /vehicles/:vehicleId/assign-driver`.
- **Added Endpoint:** `GET /api/v1/agencies/:agencyId/drivers`
- **Auth:** Required (`requireAuth` + `createRequireAgencyContext([AGENCY_OWNER, AGENCY_MANAGER])`)
- **Response (`AgencyDriverListItemView[]`):** Returns `id`, `agencyId`, `driverProfileId`, `approvalStatus`, `onboardingStatus`, `canPublishJourneys`, `isActive`, `approvedAt`, `suspendedAt`, `rejectionReason`, `userId`, `userName`, `userEmail`, `userPhoneNumber`.

---

## 2. Shared Package Contracts

### `@ishaara/shared-types`

- Envelopes: `ApiSuccessResponse<T>`, `PaginatedResponse<T>`, `ApiErrorResponse`, `PaginationMeta`, `apiSuccessSchema`, `paginatedResponseSchema`, `apiErrorResponseSchema`.
- Auth & Domain DTOs: `BetterAuthSessionPayload`, `UserProfileDto`, `PassengerProfileDto`, `DriverProfileDto`, `AgencyDto`, `AgencyMemberDto`, `AgencyDriverDto`, `VehicleDto`, `JourneyOfferDto`, `BookingDto`, `PaymentTransactionDto`, `RefundTransactionDto`, `SosIncidentDto`, `SupportTicketDto`, `NotificationPushConfigDto`, `PlatformOverviewDto`.
- Realtime: `REALTIME_EVENTS`, `RealtimeEventName`, `RealtimeEventEnvelope<TPayload>`, `RealtimeEventPayloadMap`, `ROOM_BUILDERS`.

### `@ishaara/api-client`

- `ApiClient`: enforces `credentials: 'include'`, `X-Request-Id` correlation IDs, optional `X-Agency-Id` header, request timeout (`15000ms` default), `AbortSignal` cancellation forwarding, safe `GET`-only transient retries, and Zod payload/error parsing (`IshaaraApiError`).
- `createIshaaraClient(config)`: structured clients for `auth`, `users`, `passengers`, `drivers`, `agencies`, `invitations`, `vehicles`, `journeys`, `bookings`, `payments`, `notifications`, and `admin`.
- `createIshaaraSocketClient(options)`: `socket.io-client` wrapper with `withCredentials: true`, room join/leave acknowledgments, and typed event listeners.
