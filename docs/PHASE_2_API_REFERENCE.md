# Phase 2 API Reference

All routes are mounted under `API_PREFIX` (`/api/v1`) and documented in OpenAPI 3.1 at `GET /api/v1/openapi.json` and `GET /api/v1/docs`.

## Users & Identity (`/api/v1/users`)

| Method  | Path                                   | Auth    | Description                                                |
| ------- | -------------------------------------- | ------- | ---------------------------------------------------------- |
| `GET`   | `/users/me`                            | Session | Get authenticated user profile & active agency memberships |
| `PATCH` | `/users/me`                            | Session | Update `name` or `image` (mass-assignment protected)       |
| `GET`   | `/users/me/account-status`             | Session | Get account status and lifecycle timestamps                |
| `POST`  | `/users/me/deactivate`                 | Session | Deactivate account and revoke all active sessions          |
| `POST`  | `/users/me/request-deletion`           | Session | Request account deletion and revoke all active sessions    |
| `GET`   | `/users/me/sessions`                   | Session | List active user sessions (tokens omitted)                 |
| `POST`  | `/users/me/sessions/:sessionId/revoke` | Session | Revoke a specific owned session                            |

## Passengers (`/api/v1/passengers`)

| Method | Path             | Auth    | Description                                                    |
| ------ | ---------------- | ------- | -------------------------------------------------------------- |
| `GET`  | `/passengers/me` | Session | Retrieve or initialize passenger profile                       |
| `PUT`  | `/passengers/me` | Session | Update emergency contacts, preferences, and verified photo key |

## Drivers (`/api/v1/drivers`)

| Method  | Path                       | Auth    | Description                                                                     |
| ------- | -------------------------- | ------- | ------------------------------------------------------------------------------- |
| `POST`  | `/drivers/onboard`         | Session | Start or update driver onboarding (`INDIVIDUAL` or `AGENCY`)                    |
| `GET`   | `/drivers/me`              | Session | Get driver profile, verification status, and agency links                       |
| `PATCH` | `/drivers/me`              | Session | Update driver profile/availability (requires approval for availability)         |
| `GET`   | `/drivers/me/verification` | Session | Get driver verification case and submitted documents                            |
| `POST`  | `/drivers/me/documents`    | Session | Submit driver KYC document (`IDENTITY_CARD`, `DRIVING_LICENCE`, `DRIVER_BADGE`) |

## Agencies & Memberships (`/api/v1/agencies`)

| Method   | Path                                                    | Auth / Scope    | Description                                           |
| -------- | ------------------------------------------------------- | --------------- | ----------------------------------------------------- |
| `POST`   | `/agencies`                                             | Session         | Register agency and bind creator as `AGENCY_OWNER`    |
| `GET`    | `/agencies/:agencyId`                                   | Agency Member   | View agency details                                   |
| `PATCH`  | `/agencies/:agencyId`                                   | `AGENCY_OWNER`  | Update agency details                                 |
| `GET`    | `/agencies/:agencyId/verification`                      | Owner / Manager | View agency verification status                       |
| `POST`   | `/agencies/:agencyId/verification/documents`            | Owner / Manager | Submit agency verification document                   |
| `GET`    | `/agencies/:agencyId/members`                           | Owner / Manager | List agency members                                   |
| `PATCH`  | `/agencies/:agencyId/members/:membershipId`             | `AGENCY_OWNER`  | Update member role or `ACTIVE`/`SUSPENDED` status     |
| `DELETE` | `/agencies/:agencyId/members/:membershipId`             | `AGENCY_OWNER`  | Revoke membership and deactivate agency driver access |
| `PATCH`  | `/agencies/:agencyId/drivers/:driverProfileId/approval` | Owner / Manager | Approve, reject, or suspend agency driver             |

## Driver Invitations

| Method | Path                                                   | Auth / Scope    | Description                                             |
| ------ | ------------------------------------------------------ | --------------- | ------------------------------------------------------- |
| `POST` | `/agencies/:agencyId/invitations`                      | Owner / Manager | Create single-use invitation (token hashed via SHA-256) |
| `GET`  | `/agencies/:agencyId/invitations`                      | Owner / Manager | List agency invitations                                 |
| `POST` | `/agencies/:agencyId/invitations/:invitationId/resend` | Owner / Manager | Rotate token and resend invitation                      |
| `POST` | `/agencies/:agencyId/invitations/:invitationId/revoke` | Owner / Manager | Revoke pending invitation                               |
| `GET`  | `/invitations/:token`                                  | Public-safe     | Validate invitation status and agency name              |
| `POST` | `/invitations/:token/accept`                           | Session         | Accept invitation atomically and idempotently           |
| `POST` | `/invitations/:token/reject`                           | Session         | Reject pending invitation                               |

## Documents & Verification

| Method | Path                                               | Auth / Scope          | Description                                            |
| ------ | -------------------------------------------------- | --------------------- | ------------------------------------------------------ |
| `POST` | `/documents/presign-upload`                        | Authorized Owner      | Issue server-controlled presigned upload URL           |
| `POST` | `/documents/:storageObjectId/confirm`              | Uploader              | Verify uploaded object in bucket and mark `UPLOADED`   |
| `GET`  | `/documents/:storageObjectId/download-url`         | Authorized / Reviewer | Generate short-lived signed download URL               |
| `GET`  | `/verification/cases/:caseId`                      | Owner / Reviewer      | Get verification case and review history               |
| `POST` | `/verification/cases/:caseId/start-review`         | Platform Reviewer     | Transition case to `UNDER_REVIEW`                      |
| `POST` | `/verification/cases/:caseId/approve`              | Platform Reviewer     | Approve case and activate parent driver/agency/vehicle |
| `POST` | `/verification/cases/:caseId/reject`               | Platform Reviewer     | Reject case with mandatory reason                      |
| `POST` | `/verification/cases/:caseId/request-resubmission` | Platform Reviewer     | Request resubmission with mandatory reason             |
| `POST` | `/verification/cases/:caseId/suspend`              | Platform Reviewer     | Suspend approved entity with mandatory reason          |

## Vehicles (`/api/v1/vehicles`)

| Method  | Path                                   | Auth / Scope        | Description                                            |
| ------- | -------------------------------------- | ------------------- | ------------------------------------------------------ |
| `POST`  | `/vehicles`                            | Driver / Agency Mgr | Register individual or agency vehicle                  |
| `GET`   | `/vehicles/:vehicleId`                 | Owner / Agency      | View vehicle details and active assignment             |
| `PATCH` | `/vehicles/:vehicleId`                 | Owner / Agency Mgr  | Update vehicle fields (activation requires `APPROVED`) |
| `POST`  | `/vehicles/:vehicleId/assign-driver`   | Owner / Agency Mgr  | Assign driver to approved vehicle (preserves history)  |
| `POST`  | `/vehicles/:vehicleId/unassign-driver` | Owner / Agency Mgr  | Unassign active driver from vehicle                    |
| `POST`  | `/vehicles/:vehicleId/documents`       | Owner / Agency Mgr  | Submit vehicle RC/insurance/permit/fitness document    |
