# Role and Permission Model

ISHAARA uses a unified identity model managed by Better Auth. All three applications authenticate against the same `users` table.

## Global Roles (`User.globalRole`)

| Global Role         | Description                                       | Assignment Rule                                                        |
| ------------------- | ------------------------------------------------- | ---------------------------------------------------------------------- |
| `PASSENGER`         | Default identity for passengers booking rides     | Assigned server-side by default (`input: false` on Better Auth signup) |
| `INDIVIDUAL_DRIVER` | Independent driver verified for platform journeys | Granted only through server-side driver onboarding/approval workflows  |

Client applications cannot self-assert privileged roles via request payloads.

## Agency-Scoped Ownership & Membership (`AgencyMembership.role`)

Agency ownership and agency staff/drivers are modeled via `AgencyMembership` and `AgencyDriver` rather than separate authentication systems:

| Agency Role      | Scope           | Key Capabilities                                                                                                 |
| ---------------- | --------------- | ---------------------------------------------------------------------------------------------------------------- |
| `AGENCY_OWNER`   | Single `Agency` | Manage agency profile, invite/approve/suspend drivers, manage fleet, set policies, view settlements, monitor SOS |
| `AGENCY_MANAGER` | Single `Agency` | Invite drivers, manage fleet assignments, monitor ongoing journeys and SOS                                       |
| `AGENCY_DRIVER`  | Single `Agency` | Publish authorized agency journeys, accept/reject booking requests within agency rules                           |

## Enforcement Layers

1. **Authentication (`requireAuth`)**: Verifies Better Auth session and rejects inactive accounts (`isActive = false`).
2. **Global RBAC (`requireGlobalRole`)**: Checks `req.auth.user.globalRole`.
3. **Tenant / Agency Isolation (`requireAgencyContext`)**: Extracts `agencyId` from route params or `X-Agency-Id`, verifies an active `AgencyMembership` record for `(userId, agencyId)`, attaches `req.agencyContext`, and prevents cross-agency access.
4. **Permission Matrix (`src/auth/permissions/permission-matrix.ts`)**: Fine-grained capability map used by services and authorization checks.
