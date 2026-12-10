# ISHAARA Backend — Phase 6 Threat Model & Security Review

## 1. Threat Matrix & Implemented Mitigations

| Threat                                                     | Mitigation Implemented                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Privilege Escalation via Client Headers / JWT Spoofing** | Platform roles (`PLATFORM_ADMIN`, `PLATFORM_REVIEWER`, `SUPPORT_AGENT`, `FINANCE_OPERATOR`, `SECURITY_OPERATOR`) are resolved strictly from server-owned PostgreSQL `admin_role_assignments` rows (and `User.isPlatformReviewer`). Self-revoking active `PLATFORM_ADMIN` is blocked. |
| **Unrestricted Super-Admin / Agent Bloat**                 | Policy-driven permission set (`resolveEffectivePlatformPermissions`). `SUPPORT_AGENT` cannot touch finance, user suspensions, verification approvals, or flags; `FINANCE_OPERATOR` cannot suspend users or alter flags.                                                              |
| **Agency Tenant Leakage**                                  | `/analytics/agency/overview` requires `createRequireAgencyContext([AGENCY_OWNER, AGENCY_MANAGER])` and queries strictly by `req.agencyContext.agencyId`. Agencies cannot access `/api/v1/admin/*` or `/api/v1/analytics/platform/*`.                                                 |
| **Ledger Tampering / Unbalanced Adjustments**              | Database triggers `trg_ledger_journal_entries_immutable_update` and `trg_ledger_entries_immutable_update` block SQL `UPDATE` mutations on historical ledger entries. Corrections require append-only balanced compensating entries (`SUM(DEBIT) == SUM(CREDIT)`).                    |
| **Metrics & Job Data Exposure**                            | `/ops/metrics`, `/ops/jobs/failed`, and `/notifications/analytics` require `platform:observability:read`. Failed job payloads and audit metadata pass through `sanitizeSecurityMetadata(...)`.                                                                                       |
| **Support Internal Notes Leakage**                         | Non-staff ticket readers have `internalNotes` stripped by Prisma query projection (`false`); `/support/tickets/:ticketId/internal-notes` checks `platform:support:notes`.                                                                                                            |
| **Device Token Theft / Cross-User Revocation**             | Tokens hashed via SHA-256 (`tokenHash`), raw tokens omitted from list queries, only `***last4` masked preview returned on registration, and revocation scopes by `{ id, userId }`.                                                                                                   |
| **Feature Flag / Maintenance Abuse**                       | Mutating flags requires `platform:flags:manage`, audited via `recordAdminAction`, and critical limit configs are Zod-validated. `MAINTENANCE_MODE` keeps `/health*`, `/admin*`, `/feature-flags*`, and `/ops*` accessible so operators are never locked out.                         |

---

## 2. Verification Summary

Security boundaries were tested via Vitest unit checks (`phase6-domains.test.ts`), HTTP RBAC & maintenance boundary tests (`phase6-security.test.ts`), and real PostgreSQL immutability + tenant isolation tests (`postgres-phase6-operations.test.ts`).
