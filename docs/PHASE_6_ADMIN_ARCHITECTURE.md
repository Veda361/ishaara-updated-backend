# ISHAARA Backend — Phase 6 Platform Administration & RBAC Architecture

## 1. Platform Roles vs. Agency & Global Roles

ISHAARA preserves strict separation across three authorization layers:

1. **Global Roles (`User.globalRole`):** `PASSENGER`, `INDIVIDUAL_DRIVER`.
2. **Agency-Scoped Roles (`AgencyMembership.role`):** `AGENCY_OWNER`, `AGENCY_MANAGER`, `AGENCY_DRIVER` (strictly scoped to one `agencyId`).
3. **Platform Operations Roles (`AdminRoleAssignment.role`):** `PLATFORM_ADMIN`, `PLATFORM_REVIEWER`, `SUPPORT_AGENT`, `FINANCE_OPERATOR`, `SECURITY_OPERATOR`.

An agency owner or manager never receives platform-wide access via agency membership, and platform permissions are resolved strictly from PostgreSQL `admin_role_assignments` (plus backward-compatible legacy `User.isPlatformReviewer` mapping to `PLATFORM_REVIEWER`). Client headers such as `X-Admin-Role` are ignored.

---

## 2. Role & Permission Matrix

| Permission                        | PLATFORM_ADMIN | PLATFORM_REVIEWER | SUPPORT_AGENT | FINANCE_OPERATOR | SECURITY_OPERATOR |
| --------------------------------- | :------------: | :---------------: | :-----------: | :--------------: | :---------------: |
| `platform:overview:read`          |      Yes       |        Yes        |       -       |       Yes        |        Yes        |
| `platform:users:read`             |      Yes       |         -         |       -       |        -         |        Yes        |
| `platform:users:manage`           |      Yes       |         -         |       -       |        -         |        Yes        |
| `platform:agencies:read`          |      Yes       |        Yes        |       -       |        -         |         -         |
| `platform:agencies:manage`        |      Yes       |         -         |       -       |        -         |         -         |
| `platform:drivers:read`           |      Yes       |        Yes        |       -       |        -         |         -         |
| `platform:vehicles:read`          |      Yes       |        Yes        |       -       |        -         |         -         |
| `platform:journeys:read`          |      Yes       |         -         |       -       |        -         |         -         |
| `platform:bookings:read`          |      Yes       |         -         |      Yes      |       Yes        |         -         |
| `platform:bookings:review`        |      Yes       |         -         |       -       |        -         |        Yes        |
| `platform:verification:review`    |      Yes       |        Yes        |       -       |        -         |         -         |
| `platform:moderation:read`        |      Yes       |        Yes        |      Yes      |        -         |         -         |
| `platform:moderation:manage`      |      Yes       |        Yes        |       -       |        -         |         -         |
| `platform:support:read`           |      Yes       |        Yes        |      Yes      |        -         |         -         |
| `platform:support:manage`         |      Yes       |        Yes        |      Yes      |        -         |         -         |
| `platform:support:notes`          |      Yes       |        Yes        |      Yes      |        -         |         -         |
| `platform:sos:read`               |      Yes       |        Yes        |      Yes      |        -         |         -         |
| `platform:sos:manage`             |      Yes       |        Yes        |      Yes      |        -         |         -         |
| `platform:finance:read`           |      Yes       |         -         |       -       |       Yes        |         -         |
| `platform:reconciliation:run`     |  Configurable  |         -         |       -       |       Yes        |         -         |
| `platform:reconciliation:resolve` |  Configurable  |         -         |       -       |       Yes        |         -         |
| `platform:security:read`          |      Yes       |         -         |       -       |        -         |        Yes        |
| `platform:security:manage`        |       -        |         -         |       -       |        -         |        Yes        |
| `platform:audit:read`             |      Yes       |         -         |       -       |        -         |        Yes        |
| `platform:analytics:read`         |      Yes       |         -         |       -       |       Yes        |         -         |
| `platform:observability:read`     |      Yes       |         -         |       -       |        -         |        Yes        |
| `platform:flags:read`             |      Yes       |         -         |       -       |        -         |         -         |
| `platform:flags:manage`           |      Yes       |         -         |       -       |        -         |         -         |
| `platform:roles:manage`           |      Yes       |         -         |       -       |        -         |         -         |

Configurable custom per-assignment permissions in `AdminRoleAssignment.permissions` allow granting or scoping explicit fine-grained policies without resorting to unrestricted superuser access.

---

## 3. Audit Trail Guarantees

Every sensitive platform administrative operation calls `recordAdminAction` inside the same PostgreSQL transaction as the state change, writing both an `AdminActionLog` row (capturing `actorRole`, `reason`, `beforeState`, and `afterState`) and a corresponding `AuditLog` entry. Suspending a user atomically revokes all active Better Auth sessions (`sessions` deletion).
