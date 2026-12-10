# Agency Tenancy & Isolation Architecture

## Separation of Global Identity & Agency Roles

- **Global roles (`User.globalRole`):** `PASSENGER` | `INDIVIDUAL_DRIVER`.
- **Agency-scoped roles (`AgencyMembership.role`):** `AGENCY_OWNER` | `AGENCY_MANAGER` | `AGENCY_DRIVER`.
- A user may hold memberships across multiple agencies, or act as a passenger globally while managing/driving for an agency, without mixing tenant scopes.

## Database Entities

- `Agency` (`agencies`): legal/business name, display name, unique `slug`, contact metadata, address, registration number, `workflowStatus`, `operationalStatus`, `ownerId`.
- `AgencyMembership` (`agency_memberships`): `(agencyId, userId)` unique binding with `role`, `status` (`ACTIVE | SUSPENDED | REVOKED`), `invitationId`, `joinedAt`, `revokedAt`, `revocationReason`.
- `AgencyDriver` (`agency_drivers`): `(agencyId, driverProfileId)` operational association tracking `approvalStatus`, `onboardingStatus`, `canPublishJourneys`, `approvedAt`, `suspendedAt`, `rejectionReason`.

## Tenant Isolation Controls

1. `createRequireAgencyContext(allowedRoles)` validates `agencyId` UUID from route params or `X-Agency-Id`, queries PostgreSQL for an active `AgencyMembership` on an active `Agency` matching `req.auth.user.id`, and attaches `req.agencyContext`.
2. Middleware ordering validates `params` -> enforces `requireAgency` -> validates `body`, preventing unauthorized callers from reaching schema validation or service layers.
3. All repository queries filter strictly by `agencyContext.agencyId` and `membershipId` / `driverProfileId` ownership, preventing IDOR and cross-agency reads/updates/deletes.
4. Primary `AGENCY_OWNER` membership cannot be downgraded or revoked via member management endpoints.
