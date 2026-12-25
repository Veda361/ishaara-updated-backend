# ISHAARA — Platform Admin Temporary Password-Only Authentication Audit

**Date:** 2026-12-16  
**Scope:** `ishara-updated-backend`, `platform-admin`, `packages/api-client`, `packages/shared-types`  
**Status:** Audit Complete — Awaiting Approval Before Implementation

---

## 1. Executive Summary

ISHAARA currently authenticates all users—including Platform Admin operators—exclusively through **Better Auth (`1.7.30`)** using **Phone Number + OTP** (`phoneNumber` plugin) or optional Google OAuth (`socialProviders.google`). Email-and-password authentication is explicitly disabled (`emailAndPassword: { enabled: false }`), and the `platform-admin` login UI (`PlatformAdminAuthGate`) only renders a phone-number OTP login flow.

Because the OTP delivery provider is currently unavailable, Platform Admin operators cannot sign in to `platform-admin` in development/staging environments where SMS OTP delivery is blocked or unavailable.

This audit examines the existing authentication, authorization, session, cookie, rate-limiting, OTP, and frontend login implementations, and proposes a tightly scoped, temporary, environment-gated **password-only Platform Admin authentication flow** that preserves Better Auth as the single session authority, leaves Driver OTP and Passenger authentication untouched, enforces strict `PLATFORM_ADMIN` RBAC and production rejection safeguards, and maintains full auditability.

---

## 2. Existing Authentication & Authorization Inventory

### 2.1 Better Auth Configuration & Mounting

| Component | File Path | Observed Configuration / Behavior |
| --- | --- | --- |
| Auth Core Config | `ishara-updated-backend/src/config/auth.ts` | Defines `secret` (`BETTER_AUTH_SECRET`), `baseURL` (`BETTER_AUTH_URL`), `basePath` (`${API_PREFIX}/auth`, default `/api/v1/auth`), `trustedOrigins` (`CORS_ALLOWED_ORIGINS`), `cookiePrefix: 'ishaara'`, `cookieSameSite` (`AUTH_COOKIE_SAME_SITE`, default `lax`), `cookieDomain`, `cookieCacheEnabled` (`AUTH_SESSION_COOKIE_CACHE_ENABLED`, default `false`), `useSecureCookies` (`NODE_ENV === 'production'` or HTTPS `APP_URL` + `BETTER_AUTH_URL`), `sessionExpiresInSeconds: 604800` (7 days), `sessionUpdateAgeSeconds: 86400` (24h). |
| Better Auth Instance | `ishara-updated-backend/src/auth/better-auth.ts` | Uses `prismaAdapter(prisma, { provider: 'postgresql' })`, `emailAndPassword: { enabled: false }`, `phoneNumber` plugin (6-digit OTP, 5m TTL, 3 attempts, `signUpOnVerification`), optional `socialProviders.google`, `generateId: 'uuid'`. Marks `User` fields `globalRole`, `accountStatus`, `isActive`, `isPlatformReviewer` as `input: false`. |
| Express Handler | `ishara-updated-backend/src/auth/auth.routes.ts` & `src/app.ts` | `betterAuthNodeHandler` (`toNodeHandler(auth)`) is mounted in `src/app.ts` at `${env.API_PREFIX}/auth/*splat` **before** `express.json()`. Rate limiters are mounted ahead of Better Auth on `/auth/phone-number/send-otp`, `/auth/phone-number/verify`, `/auth/sign-in/*splat`, and `/auth/callback/*splat`. |
| Password Crypto Stack | `better-auth/crypto` (`@noble/hashes/scrypt.js`) | Better Auth natively provides `hashPassword` and `verifyPassword` using `scrypt` (`N: 16384, r: 16, p: 1, dkLen: 64`) with 16-byte random hex salt (`<saltHex>:<keyHex>`) and `constantTimeEqual`. |

### 2.2 Admin Account Model & Role/Permission Model

| Model / Module | File Path | Observed Structure & Enforcement |
| --- | --- | --- |
| `User` Model | `ishara-updated-backend/prisma/schema.prisma` | Columns: `id` (UUID), `name`, `email` (unique), `emailVerified`, `phoneNumber` (unique, nullable), `phoneNumberVerified`, `globalRole` (`PASSENGER \| INDIVIDUAL_DRIVER`), `accountStatus` (`ACTIVE \| DEACTIVATED \| SUSPENDED \| PENDING_DELETION \| DELETED`), `isActive` (Boolean), `isPlatformReviewer` (Boolean). **Note:** There is no `username` column on `User`; `email` is the unique login identifier. |
| `Session` & `Account` | `ishara-updated-backend/prisma/schema.prisma` | `Session` stores `id`, `expiresAt`, `token` (unique), `ipAddress`, `userAgent`, `userId` (cascade delete). `Account` stores OAuth/credential links (`providerId`, `accountId`, `userId`, `password`). |
| `AdminRoleAssignment` | `ishara-updated-backend/prisma/schema.prisma` | Stores platform-level roles (`PLATFORM_ADMIN`, `PLATFORM_REVIEWER`, `SUPPORT_AGENT`, `FINANCE_OPERATOR`, `SECURITY_OPERATOR`), `permissions` (`String[]`), `isActive`, `grantedByUserId`, `expiresAt`, `revokedAt`. Unique on `(userId, role)`. |
| Platform Permissions | `ishara-updated-backend/src/auth/permissions/platform-permissions.ts` | Defines 29 granular permissions (`ALL_PLATFORM_PERMISSIONS`) and `PLATFORM_ROLE_DEFAULT_PERMISSIONS`. `PlatformRole.PLATFORM_ADMIN` includes `platform:overview:read`, `platform:verification:review`, `platform:users:read`, `platform:users:manage`, `platform:roles:manage`, etc. `resolveEffectivePlatformPermissions()` merges role defaults with validated custom permissions. |
| RBAC Middleware | `ishara-updated-backend/src/middleware/platform-permission.ts` & `src/middleware/platform-reviewer.ts` | `requirePlatformPermission(...)` and `requirePlatformPermissionWithError(...)` call `resolvePlatformAuthForUser()`, querying active non-expired `AdminRoleAssignment` rows in PostgreSQL (except in non-PostGIS test mode when preloaded roles/permissions are supplied). `requirePlatformReviewer` checks `isPlatformReviewer` or `platform:verification:review`. Client headers such as `X-Admin-Role` are never trusted. |
| Admin & Ops Routes | `src/modules/admin/admin.routes.ts`, `security-operations`, `finance-operations`, `reconciliation`, `moderation`, `feature-flags`, `analytics`, `operational-monitoring`, `verification`, `support`, `sos`, `notifications` | Every admin/platform endpoint requires `authenticate` (`createAuthenticateSessionMiddleware`) followed by `requirePlatformPermission(...)` or `requirePlatformReviewer`. |

### 2.3 Session, Cookie & Revocation Enforcement

| Component | File Path | Observed Behavior |
| --- | --- | --- |
| Session Resolution | `ishara-updated-backend/src/auth/session.service.ts` | `resolveSessionFromHeaders` calls `auth.api.getSession({ headers: fromNodeHeaders(headers), ...(!authConfig.cookieCacheEnabled ? { query: { disableCookieCache: true } } : {}) })`. Because `AUTH_SESSION_COOKIE_CACHE_ENABLED` defaults to `false`, every request verifies the session directly against PostgreSQL. |
| Auth Middleware | `ishara-updated-backend/src/auth/auth.middleware.ts` | Rejects missing/expired/revoked sessions with `401 UnauthorizedError` (`UNAUTHORIZED`). Rejects accounts where `!user.isActive || user.accountStatus !== 'ACTIVE'` with `403 ForbiddenError` (`ACCOUNT_INACTIVE`). |
| Cookie Security | `ishara-updated-backend/src/auth/better-auth.ts`, `src/config/auth.ts` | Cookies use `cookiePrefix: 'ishaara'`, `httpOnly: true`, `sameSite: authConfig.cookieSameSite` (`lax` default), `secure: authConfig.useSecureCookies` (and `__Secure-` prefix when secure cookies are enabled), `path: '/'`, optional `domain`, and HMAC-SHA256 signing via `BETTER_AUTH_SECRET`. |
| Session Revocation & Suspension | `src/modules/users/users.repository.ts`, `src/modules/admin/admin.service.ts` | `users.repository.ts` (`revokeOwnedSession`, `transitionAccountLifecycle`) and `adminService.suspendUser` delete rows from `sessions` inside PostgreSQL transactions and record `AuditLog` / `AdminActionLog` entries. |

### 2.4 Existing OTP Middleware & Rate Limiting

| Component | File Path | Observed Behavior |
| --- | --- | --- |
| OTP Dispatch Service | `ishara-updated-backend/src/auth/otp/otp.service.ts` | Enforces Redis-backed resend cooldown (`ishaara:otp:cooldown:<sha256>`, `OTP_RESEND_COOLDOWN_SECONDS=60`), blocks `console-dev` SMS provider in `NODE_ENV=production`, dispatches via `SmsProvider`. |
| Rate Limiters | `ishara-updated-backend/src/middleware/rate-limit.ts` | Uses `express-rate-limit` with `RedisStore` (in-memory in `NODE_ENV=test`, fail-open on Redis error). Auth limiters: `createOtpRateLimiter` (5 / 10m), `createOtpVerifyRateLimiter` (10 / 10m), `createAuthSensitiveRateLimiter` (20 / 5m). |
| CORS & Logger Hygiene | `ishara-updated-backend/src/app.ts`, `src/config/logger.ts` | `cors()` restricts origins to `env.CORS_ALLOWED_ORIGINS` with `credentials: true`. Pino logger redacts `req.headers.authorization`, `req.headers.cookie`, `res.headers["set-cookie"]`, `*.password`, `*.otp`, `*.code`, `*.token`, `*.secret`, `*.apiKey`. |

### 2.5 Platform Admin Frontend (`platform-admin`) & Shared Packages

| Component | File Path | Observed Behavior |
| --- | --- | --- |
| Admin Login Gate | `platform-admin/src/components/PlatformAdminAuthGate.tsx` | Client component calling `platformAdminApiClient.auth.getSession()` and `users.getMe()` on mount. When unauthenticated, displays a two-step Phone OTP form (`Send Operator OTP` -> `Verify & Continue`). Lacks email/password inputs, show/hide toggle, account-disabled differentiation, and mid-session expiry handling. |
| Frontend RBAC Guard | `platform-admin/src/lib/platform-guard.ts` | `evaluatePlatformAdminAccess(user)` checks `user !== null`, `user.accountStatus === 'ACTIVE'`, non-empty `platformRoles`/`platformPermissions`, and required permissions. |
| API Client | `platform-admin/src/lib/client.ts`, `packages/api-client/src/http-client.ts`, `packages/api-client/src/resources.ts` | `ApiClient` sends `credentials: 'include'`, `X-Request-Id`, parses `ApiErrorResponse` into `IshaaraApiError` (`isUnauthorized`, `isForbidden`, `code`, `status`), and supports an `onUnauthorized` hook (currently unused by `platformAdminApiClient`). `auth` namespace exposes `getSession`, `sendPhoneOtp`, `verifyPhoneOtp`, `signInSocialGoogle`, `signOut`. |

---

## 3. Identified Gaps & Security Risks

1. **OTP Dependency Blocks Admin Access:** `platform-admin` has no non-OTP authentication path when SMS/OTP delivery is unavailable in development/staging.
2. **Unsafe Naive Fix (`emailAndPassword.enabled = true`):** Enabling Better Auth's built-in `emailAndPassword` plugin would automatically expose `/api/v1/auth/sign-up/email` (a public registration route) and allow non-admin users with credential accounts to use password login, violating the no-public-signup and explicit temporary-mode constraints.
3. **No Environment Guardrail for Temporary Password Auth:** `src/config/env.ts` currently lacks `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED` and `PLATFORM_ADMIN_PASSWORD_HASH` validation, including strict rejection when `NODE_ENV=production`.
4. **No Account-Level Login Throttling:** Existing rate limiters in `src/middleware/rate-limit.ts` are IP-based only; password login requires both IP-level rate limiting and account/identifier-level throttling in Redis to prevent distributed brute-force attempts.
5. **Missing Authentication Audit Events:** Failed and successful admin password sign-ins need explicit `AuditLog` entries without ever logging passwords or password hashes.
6. **Frontend Login & Session Expiry Gaps:** `PlatformAdminAuthGate.tsx` only supports Phone OTP, does not surface distinct `ACCOUNT_INACTIVE` vs generic invalid-credentials feedback, and does not catch 401 responses from downstream operational API calls (`onUnauthorized`) to display a session-expired state.

---

## 4. Proposed Architecture & Changes

### 4.1 Design Principles

- **Single Session Authority:** Implement the temporary admin password sign-in endpoint as a **Better Auth plugin** (`platformAdminPasswordAuth` in `src/auth/plugins/platform-admin-password.plugin.ts`) mounted inside `betterAuth.plugins` at `/api/v1/auth/platform-admin/sign-in` (`POST`).
  - Inherits Better Auth's `formCsrfMiddleware` / `originCheckMiddleware` (validating `Origin`/`Referer` against `trustedOrigins` and Fetch Metadata headers).
  - Creates native PostgreSQL `Session` records via `ctx.context.internalAdapter.createSession(user.id)` and sets signed `HttpOnly`, `SameSite`, `Secure` cookies via `setSessionCookie()`.
  - Keeps `emailAndPassword.enabled: false` (no `/sign-up/email` public registration endpoint).
  - Leaves `phoneNumber` OTP (Driver/Passenger) and Google OAuth completely unchanged.
- **No Privilege Escalation:** Password verification alone never creates users or grants roles. Login succeeds **only** if all of the following hold against PostgreSQL:
  1. Temporary mode is enabled (`PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=true`) and runtime environment is not production (unless an explicitly reviewed production policy override flag is set and validated).
  2. `PLATFORM_ADMIN_PASSWORD_HASH` is configured in valid `better-auth/crypto` `scrypt` (`saltHex:keyHex`) format and `verifyPassword` matches (with constant-time dummy verification when the account is missing to mitigate user-enumeration timing leaks).
  3. The `User` row already exists for the normalized email (`email.trim().toLowerCase()`).
  4. The `User` account is active (`user.isActive === true`, `user.accountStatus === 'ACTIVE'`, `user.deletedAt === null`).
  5. The `User` has an active, non-expired `AdminRoleAssignment` for `PlatformRole.PLATFORM_ADMIN`, and `resolveEffectivePlatformPermissions()` includes `platform:verification:review` and `platform:overview:read`.
- **Error Handling & Enumeration Resistance:**
  - Wrong password or unknown user -> `401 Unauthorized` with generic message `"Invalid email or password"` (`INVALID_CREDENTIALS`).
  - Password valid + existing user disabled/suspended -> `403 Forbidden` (`ACCOUNT_INACTIVE`).
  - Password valid + existing active user lacks `PLATFORM_ADMIN` role or required verification permissions -> `403 Forbidden` (`PLATFORM_ADMIN_REQUIRED`).
  - Feature disabled -> `404` or `403` (`PLATFORM_ADMIN_PASSWORD_AUTH_DISABLED`); production without explicit reviewed policy -> `403` (`PLATFORM_ADMIN_PASSWORD_AUTH_FORBIDDEN_IN_PRODUCTION`).
  - Rate-limited (IP or account) -> `429 Too Many Requests` (`RATE_LIMIT_EXCEEDED`).

### 4.2 Environment Configuration (`ishara-updated-backend`)

Add to `src/config/env.ts` and `.env.example` (placeholders only):

- `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=false` (boolean, default `false`)
- `PLATFORM_ADMIN_PASSWORD_HASH=` (optional string; required and validated as `scrypt` `<32-hex>:<128-hex>` format when `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=true`)
- `PLATFORM_ADMIN_PASSWORD_AUTH_PROD_POLICY_APPROVED=false` (optional explicit production policy flag, default `false`):
  - When `NODE_ENV === 'production'` and `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED === true` without `PLATFORM_ADMIN_PASSWORD_AUTH_PROD_POLICY_APPROVED === true`, `parseEnv()` throws a startup validation error.
  - Additionally, in `createApp()` / plugin execution, if `runtimeEnvironment === 'production'` and `PLATFORM_ADMIN_PASSWORD_AUTH_PROD_POLICY_APPROVED !== true`, requests to `/api/v1/auth/platform-admin/sign-in` are rejected with `403`.

### 4.3 Rate Limiting & Audit Logging

- **IP-level rate limiting:** Mount a dedicated `createPlatformAdminAuthRateLimiter()` (e.g., 10 requests / 15 minutes per IP, Redis-backed in dev/staging/prod, in-memory in `test`) on `${env.API_PREFIX}/auth/platform-admin/sign-in` in `src/app.ts`.
- **Account-level throttling:** Track failed attempts in Redis (with in-memory fallback in `NODE_ENV=test`) keyed by `ishaara:rl:admin-login:acct:<sha256(email)>` (e.g., max 5 failed attempts per 15-minute window, cleared on successful login).
- **Audit logging:** Record every successful, failed, denied, and throttled attempt via `recordAuditLog()` (`AuditLog` table) and `logger.info` / `logger.warn` with hashed email (`sha256` prefix) or `userId`, `ipAddress`, `requestId`, and `reason`—never logging plaintext passwords or hashes.

### 4.4 Shared Packages & `platform-admin` Frontend

- `packages/api-client`: Add `auth.signInPlatformAdmin({ email, password }, signal)` calling `POST /auth/platform-admin/sign-in` (`rawEnvelope: true`) and export any supporting types in `@ishaara/shared-types`.
- `platform-admin/src/lib/client.ts`: Wire `onUnauthorized` notification so mid-session `401` responses trigger session-expired handling in the UI.
- `platform-admin/src/components/PlatformAdminAuthGate.tsx`:
  - Replace/update the login form with Email/username input (`type="text"` / `email`, validated), Password input with Show/Hide toggle (`Eye` / `EyeOff`), Login button with loading state (`submitting`).
  - Surface distinct, safe error banners for:
    - Invalid credentials (`INVALID_CREDENTIALS` / `401`).
    - Account disabled (`ACCOUNT_INACTIVE` / `403`).
    - Insufficient admin permissions (`PLATFORM_ADMIN_REQUIRED` / `403`).
    - Rate limiting (`429`).
    - Session expired (`401` after an active session or from `onUnauthorized` listener).
  - Never include password hashes, secrets, or `PLATFORM_ADMIN_*` secrets in frontend env or bundles.

### 4.5 Verification & Test Plan

Add comprehensive tests covering all 10 required scenarios:
1. Valid `PLATFORM_ADMIN` credentials -> session cookie set, `sessions` row created, `users/me` and `/admin/overview` succeed, audit log written.
2. Invalid password -> `401 INVALID_CREDENTIALS`, no session created, audit logged.
3. Unknown account -> `401 INVALID_CREDENTIALS` (generic error, constant-time verification), no user created.
4. Disabled / suspended admin account (`isActive=false` or `accountStatus='SUSPENDED'`) -> `403 ACCOUNT_INACTIVE`, no session created.
5. Non-admin account (e.g., Passenger, Driver, or non-`PLATFORM_ADMIN` without verification permission) attempting admin login -> `403 PLATFORM_ADMIN_REQUIRED`, no session created.
6. Rate limiting (IP-level and account-level throttling) -> `429 RATE_LIMIT_EXCEEDED`.
7. Session expiration -> expired session rejected with `401 UNAUTHORIZED`.
8. Session revocation -> deleted/revoked session (`users/me/sessions/:id/revoke` or `adminService.suspendUser`) immediately rejected with `401 UNAUTHORIZED` / `403 ACCOUNT_INACTIVE`.
9. OTP-independent development/staging login -> succeeds even when `SMS_PROVIDER=disabled` and without calling `otpService`.
10. Production rejection when temporary mode is enabled -> `parseEnv` rejects `NODE_ENV=production` + `PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED=true` (without explicit policy approval), and HTTP endpoint rejects `environment: 'production'` requests.

Plus `platform-admin` unit/component tests for login states, error mapping (`INVALID_CREDENTIALS`, `ACCOUNT_INACTIVE`, `RATE_LIMIT_EXCEEDED`), and session-expired handling.

