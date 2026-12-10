# ISHAARA Backend — Phase 6 Security & Audit Operations

## 1. Capabilities (`/api/v1/security-ops`)

- **Audit Log Search (`GET /security-ops/audit-logs`):** Filtered by actor, agency, action, entity type, and time window (`platform:audit:read`).
- **Administrative Action History (`GET /security-ops/admin-actions`):** Captures mandatory reasons, `beforeState`, and `afterState`.
- **Threat & Abuse Summary (`GET /security-ops/summary`):** Aggregates authentication failures, unauthorized access attempts, account/agency suspensions, rate-limit bursts, invalid/failed payment webhooks, and repeated booking cancellation/expiry abuse candidates.
- **Security Alerts (`GET/POST /security-ops/alerts`, `acknowledge`, `resolve`):** Tracked lifecycle (`OPEN -> ACKNOWLEDGED -> RESOLVED/DISMISSED`) gated by `platform:security:read` / `platform:security:manage`.

---

## 2. Sensitive Data Redaction & Retention

- `sanitizeSecurityMetadata(...)` recursively redacts keys matching `password|token|secret|otp|code|signature|authorization|cookie|privatekey|apikey|rawbody` before returning audit logs, admin action metadata, alert details, or failed BullMQ job payloads.
- Configurable environment retention windows (`AUDIT_LOG_RETENTION_DAYS=365`, `SECURITY_ALERT_RETENTION_DAYS=180`) are enforced via `POST /security-ops/retention/sweep` (supports `dryRun`) and the scheduled `DATA_RETENTION` BullMQ worker, deleting only closed (`RESOLVED`/`DISMISSED`) expired alerts and aged audit logs.
