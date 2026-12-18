# ISHAARA — Platform Admin Temporary Password-Only Authentication Implementation Report

**Date:** 2026-12-17  
**Scope:** `ishara-updated-backend`, `platform-admin`, `packages/api-client`  
**Status:** Implemented & Verified

---

## 1. Files Changed

### Backend (`ishara-updated-backend`)
- `src/config/env.ts` — Added `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED` (default `false`), `PLATFORM_ADMIN_PASSWORD_HASH`, and `PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL`; enforced strict `NODE_ENV === 'production'` rejection (no production override), Better Auth `scrypt` hash format validation (`<32-hex-salt>:<128-hex-key>`), and required hash/email validation when enabled in non-production.
- `src/auth/platform-admin-password.service.ts` — Implemented `PlatformAdminPasswordService` verifying exclusively against `PLATFORM_ADMIN_PASSWORD_HASH` via `better-auth/crypto` `verifyPassword` (constant-time `scrypt` + dummy verification on misconfiguration), resolving the configured active `PLATFORM_ADMIN` account in PostgreSQL, enforcing `isActive` / `accountStatus === 'ACTIVE'` and `AdminRoleAssignment` (`PLATFORM_ADMIN` + `platform:overview:read` + `platform:verification:review`), Redis-backed account throttling (with in-memory test fallback), and `AuditLog` recording.
- `src/auth/plugins/platform-admin-password.plugin.ts` — Implemented Better Auth plugin `platformAdminPasswordAuth` exposing `POST /api/v1/auth/platform-admin/sign-in` with `formCsrfMiddleware`, `platformAdminCsrfAndOriginMiddleware` (active in all environments including `test`), `internalAdapter.createSession`, `setSessionCookie`, and stripped safe user output (`accounts` and `deletedAt` omitted).
- `src/auth/better-auth.ts` — Exported `createAuthInstance` and registered `platformAdminPasswordAuth()` while preserving `emailAndPassword: { enabled: false }` and leaving `phoneNumber` OTP and `googleOAuth` untouched.
- `src/auth/auth.routes.ts` — Exported `createBetterAuthNodeHandler` alongside `betterAuthNodeHandler`.
- `src/middleware/rate-limit.ts` — Added IP-level `createPlatformAdminAuthRateLimiter` (`10` requests per `15` minutes, Redis-backed in dev/staging/prod, in-memory in `test`).
- `src/app.ts` — Added production runtime block on `${env.API_PREFIX}/auth/platform-admin/*splat` and mounted `createPlatformAdminAuthRateLimiter` before Better Auth.
- `.env.example` — Added placeholders (`PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=false`, `PLATFORM_ADMIN_PASSWORD_HASH=`, `PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL=`) with hash-generation instructions.
- `src/tests/setup.ts` — Initialized `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=false`, `PLATFORM_ADMIN_PASSWORD_HASH=''`, `PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL=''` for deterministic test runs.
- `src/tests/unit/env.test.ts` — Added environment validation tests for production rejection, `scrypt` format enforcement, and required hash/email checks.
- `src/tests/security/platform-admin-password-auth.test.ts` — Added 12 end-to-end security tests covering valid login, OTP independence, secure cookies, invalid/mismatched credentials, disabled account, non-admin/reviewer accounts, no public registration, Origin/CSRF enforcement, IP & account rate limiting, session expiration/revocation, production rejection, feature-disabled rejection, and suspended-session blocking.

### Shared Client (`packages/api-client`)
- `src/resources.ts` — Added `auth.signInPlatformAdmin({ password, email? })` calling `POST /auth/platform-admin/sign-in` (`credentials: 'include'`, `rawEnvelope: true`).
- `src/__tests__/api-client.test.ts` — Added test for `auth.signInPlatformAdmin({ password })`.

### Platform Admin Frontend (`platform-admin`)
- `src/lib/auth-errors.ts` — Added `mapPlatformAdminAuthError()` mapping `INVALID_CREDENTIALS`, `ACCOUNT_INACTIVE`, `PLATFORM_ADMIN_REQUIRED`, `RATE_LIMIT_EXCEEDED`, and disabled/production errors safely.
- `src/lib/client.ts` — Wired `onUnauthorized` listener pub/sub (`subscribeToUnauthorizedResponses`) for mid-session 401 expiry detection.
- `src/components/PlatformAdminAuthGate.tsx` — Replaced the OTP form with a password-only login form (Password input, Show/Hide toggle, Sign In button, loading state, invalid-credentials banner, account-disabled banner, and session-expired banner).
- `src/lib/__tests__/auth-errors.test.ts` — Added frontend error-mapping, unauthorized subscription, and suspended-account guard tests.
- `.env.local` — Removed frontend `PLATFORM_ADMIN_PASSWORD_*` entries so no password or hash is stored in frontend configuration.

---

## 2. Authentication Architecture

1. **Single Session Authority:** Better Auth (`1.7.30`) remains the sole session authority, storing sessions in PostgreSQL `sessions` and issuing signed `HttpOnly`, `SameSite`, `Path=/` cookies (`ishaara.session_token`, or `__Secure-ishaara.session_token` with `Secure` when HTTPS/production secure cookies are enabled).
2. **Password-Only Endpoint:** `POST /api/v1/auth/platform-admin/sign-in` runs inside Better Auth before `express.json()`, inheriting `formCsrfMiddleware` plus strict `platformAdminCsrfAndOriginMiddleware` (`application/json` content-type, `Sec-Fetch-Site !== 'cross-site'`, trusted `Origin`/`Referer`, and rejection of cookie requests without `Origin`/`Referer`).
3. **No Public Registration & Untouched User Flows:** `emailAndPassword.enabled` remains `false` (no `/sign-up/email` or `/sign-in/email` endpoints). Driver OTP, Passenger OTP (`phoneNumber` plugin), and Google OAuth were not modified.
4. **Authorization & RBAC:** Verifying the password never creates users or grants privileges. The backend resolves `PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL` against PostgreSQL `users`, requires `isActive === true` and `accountStatus === 'ACTIVE'`, and requires an active, non-expired `AdminRoleAssignment` with `PLATFORM_ADMIN` and effective permissions `platform:overview:read` + `platform:verification:review`. Every admin API route continues enforcing `requirePlatformPermission(...)` against PostgreSQL on every request.

---

## 3. Environment Variables

Configure **only** on `ishara-updated-backend` (never in `platform-admin` or any `NEXT_PUBLIC_*` variable):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED` | `false` | Enables temporary password-only login in `development` / `test` / staging (`NODE_ENV !== 'production'`). Startup and runtime requests fail if `true` in `NODE_ENV=production`. |
| `PLATFORM_ADMIN_PASSWORD_HASH` | *(empty)* | Better Auth `scrypt` hash (`<32-hex-salt>:<128-hex-key>`). Required when enabled. |
| `PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL` | *(empty)* | Email of the existing active PostgreSQL `PLATFORM_ADMIN` user bound to temporary password sessions. Required when enabled. |

In the local untracked `ishara-updated-backend/.env`, `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=true` and `PLATFORM_ADMIN_PASSWORD_HASH` (scrypt hash of your chosen password) have been configured with `PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL=admin@ishaara.app` (update to match the active `PLATFORM_ADMIN` user email in your database).

---

## 4. Password Hash Generation & Rotation Instructions

### Generating a Better Auth `scrypt` Hash
Run from `ishara-updated-backend` without saving the plaintext command in shell history (`HISTCONTROL=ignorespace` or read from stdin):

```bash
cd /home/dev/updated-ishaara/ishara-updated-backend
node -e "
import('node:readline').then(async ({ createInterface }) => {
  const { hashPassword } = await import('better-auth/crypto');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.question('Enter temporary admin password: ', async (pw) => {
    rl.close();
    console.log(await hashPassword(pw));
  });
});
"
```

Copy the resulting `<32-hex-salt>:<128-hex-key>` output into `PLATFORM_ADMIN_PASSWORD_HASH=` in `ishara-updated-backend/.env`.

### Password Rotation & Decommissioning
1. Generate a new `scrypt` hash using the command above and update `PLATFORM_ADMIN_PASSWORD_HASH` in the backend secret manager / `.env`.
2. Restart the backend API process so the new `env` configuration takes effect.
3. Revoke all active admin sessions in PostgreSQL (`DELETE FROM sessions WHERE user_id = '<admin-user-id>';`) or via `POST /api/v1/users/me/sessions/:sessionId/revoke` so operators must re-authenticate with the rotated password.
4. Once the OTP provider is restored, set `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=false` and clear `PLATFORM_ADMIN_PASSWORD_HASH` and `PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL`.

---

## 5. Actual Verification & Test Results

All commands were executed after the final edit:

| Package / App | Command | Result |
| --- | --- | --- |
| `@ishaara/api-client` | `npm run typecheck && npm run build && npm test` | Passed: `tsc --noEmit`, `tsc -p tsconfig.json`, `vitest run` (`1` test file, `10/10` tests passed). |
| `platform-admin` | `npm run typecheck && npm run lint && npm test && npm run build` | Passed: `tsc --noEmit`, `eslint .`, `vitest run` (`2` test files, `5/5` tests passed), `next build` (static production build succeeded). |
| `ishara-updated-backend` | `npm run typecheck && npm run lint && npm test && npm run build` | Passed: `tsc --noEmit`, `eslint .` (`0` errors, `0` warnings), `vitest run` (`29` passed, `6` skipped PostgreSQL/PostGIS DB-gated suites out of `35` files; `142` passed, `13` skipped tests out of `155`, including `12/12` in `src/tests/security/platform-admin-password-auth.test.ts` and `10/10` in `src/tests/unit/env.test.ts`), `tsc -p tsconfig.build.json`. |

**Note on DB-gated tests:** The 6 skipped files (`postgres-*` and `postgis-geospatial`) require `RUN_POSTGIS_TESTS=true` with a local test PostgreSQL instance and were skipped by the default `vitest run` configuration. The new `platform-admin-password-auth.test.ts` suite exercises the real Better Auth instance, cookie signing/verification, CSRF/Origin checks, rate limiting, and RBAC middleware using mocked Prisma session/user/role delegates.

---

## 6. Security Limitations

1. **Shared Temporary Passphrase:** Because password-only mode uses a single `PLATFORM_ADMIN_PASSWORD_HASH` bound to `PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL`, all operators using this temporary mode share one credential and audit trail attribution (`actorId`). Individual operator accountability should be restored as soon as OTP delivery is available.
2. **No MFA While OTP Is Unavailable:** Possession of the temporary password alone grants a session (mitigated by strict non-production restriction, IP + account rate limiting, HTTPS/CORS/CSRF controls, and RBAC).
3. **Production Hard Block:** `NODE_ENV=production` unconditionally rejects `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=true` at both startup (`parseEnv`) and HTTP routing (`createApp` + `PlatformAdminPasswordService`).
4. **Remote Dev DB Unreachable From Sandbox:** Live PostgreSQL verification against the remote database in `.env` timed out from this environment; before logging in locally via `platform-admin`, ensure the target `PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL` user exists in PostgreSQL with `is_active = true`, `account_status = 'ACTIVE'`, and an active `admin_role_assignments` row for `PLATFORM_ADMIN`.

---

## 7. Deployment Instructions

1. **Development / Staging (Temporary Mode):**
   - Ensure an active `User` exists in PostgreSQL with an active `AdminRoleAssignment` (`role = 'PLATFORM_ADMIN'`).
   - Set `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=true`, `PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL=<admin-email>`, and `PLATFORM_ADMIN_PASSWORD_HASH=<scrypt-hash>` in the backend environment only.
   - Ensure `CORS_ALLOWED_ORIGINS` includes the `platform-admin` origin (e.g. `http://localhost:3004` or staging HTTPS URL).
   - Start `ishara-updated-backend` and `platform-admin`; sign in at `platform-admin` with the password.
2. **Production:**
   - Keep `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=false` (default) and `PLATFORM_ADMIN_PASSWORD_HASH` / `PLATFORM_ADMIN_PASSWORD_AUTH_EMAIL` unset.
   - Production startup intentionally fails if `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=true`.

