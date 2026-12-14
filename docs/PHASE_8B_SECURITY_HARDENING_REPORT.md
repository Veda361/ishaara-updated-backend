# ISHAARA — Phase 8B Security Hardening Report

**Date:** 2026-12-14  
**Scope:** Backend (`ishara-updated-backend`), `@ishaara/api-client`, and frontend API client wrappers (`ishara-web-next`, `agency-dashboard`, `platform-admin`)  
**Status:** Complete & Verified (Live third-party sandboxes remain `BLOCKED_EXTERNAL_DEPENDENCY` until Phase 8D)

---

## 1. Per-Finding Implementation Matrix

### 8B.1 — Production Environment & Frontend URL Validation

- **Original Risk:** `NODE_ENV=production` allowed `http://` URLs in `APP_URL`, `BETTER_AUTH_URL`, and `CORS_ALLOWED_ORIGINS`, allowed omitted `CORS_ALLOWED_ORIGINS` to silently fall back to localhost ports, had a duplicated `SMS_PROVIDER === 'twilio'` check block, and frontend API clients fell back to `http://localhost:3001` when `NEXT_PUBLIC_API_BASE_URL` was missing.
- **Code Changes:**
  - Updated `src/config/env.ts` to validate `https://` and non-loopback/non-localhost hostnames for `APP_URL`, `BETTER_AUTH_URL`, and every `CORS_ALLOWED_ORIGINS` entry in `production`; required explicit `CORS_ALLOWED_ORIGINS` in `production`; extracted shared `booleanFromEnv`; removed duplicate `twilio` refinement.
  - Added `resolvePublicApiBaseUrl` in `packages/api-client/src/utils.ts` and wired it into `ishara-web-next/src/lib/api-client.ts`, `agency-dashboard/src/lib/client.ts`, and `platform-admin/src/lib/client.ts` so production builds/runtimes fail fast when `NEXT_PUBLIC_API_BASE_URL` is absent while preserving localhost fallback in development/test.
- **Files Modified:** `ishara-updated-backend/src/config/env.ts`, `.env.example`, `packages/api-client/src/utils.ts`, `ishara-web-next/src/lib/api-client.ts`, `agency-dashboard/src/lib/client.ts`, `platform-admin/src/lib/client.ts`
- **Tests Added:** `ishara-updated-backend/src/tests/unit/env.test.ts`, `packages/api-client/src/__tests__/api-client.test.ts`
- **Verification Command & Actual Result:** Verified in `npm test` (`env.test.ts` `8/8` passed) and `packages/api-client` (`7/7` passed); full post-edit test outputs logged in Section 2.
- **Remaining Limitation:** Running `next build` locally on developer workstations uses `.env.local` (`NEXT_PUBLIC_API_BASE_URL=http://localhost:3001`); CI/staging pipelines must inject `https://` API URLs at build time.

### 8B.2 — Authentication Cookie Topology & Immediate Session Enforcement

- **Original Risk:** Hardcoded `sameSite: 'lax'` lacked configuration for cross-subdomain/cross-site HTTPS topologies, and Better Auth's 5-minute `cookieCache` could honor a revoked session or suspended account briefly before hitting PostgreSQL.
- **Code Changes:**
  - Added validated `AUTH_COOKIE_SAME_SITE` (`lax | strict | none`), `AUTH_COOKIE_DOMAIN`, and `AUTH_SESSION_COOKIE_CACHE_ENABLED` (default `false`) in `src/config/env.ts` and `src/config/auth.ts`.
  - Updated `src/auth/better-auth.ts` to apply environment-driven `defaultCookieAttributes`, optional `crossSubDomainCookies`, HTTPS `useSecureCookies`, and `cookieCache.enabled` control.
  - Updated `src/auth/session.service.ts` to pass `query: { disableCookieCache: true }` when `cookieCacheEnabled` is `false`, ensuring immediate session revocation and account status enforcement via PostgreSQL + `auth.middleware.ts`.
- **Files Modified:** `src/config/env.ts`, `src/config/auth.ts`, `src/auth/better-auth.ts`, `src/auth/session.service.ts`
- **Tests Added:** `src/tests/security/phase8b-hardening.test.ts` (cookie cache default `false`, immediate `403 ACCOUNT_INACTIVE` on suspension and `401` on revoked session), `src/tests/unit/env.test.ts` (`AUTH_COOKIE_SAME_SITE` / `AUTH_COOKIE_DOMAIN` checks).
- **Remaining Limitation:** Cross-origin browser cookie delivery over live HTTPS staging domains will be exercised end-to-end in staging acceptance (`8K`).

### 8B.3 — Document Upload Content-Type & Magic-Byte Signature Validation

- **Original Risk:** `DocumentsService.confirmUpload` checked object existence and `contentLength` only, permitting disguised files (e.g., HTML scripts or executables renamed `.pdf`/`.jpg`) to transition to `UPLOADED`.
- **Code Changes:**
  - Added `inspectFileSignature`, `validateFileMagicBytes`, and `normalizeMimeType` (`%PDF-`, JPEG `FF D8 FF`, PNG `89 50 4E 47`, WebP `RIFF....WEBP`) in `src/providers/storage/file-validation.ts`.
  - Extended `StorageProvider` (`src/providers/storage/storage.provider.ts`) and `S3CompatibleStorageProvider` (`src/providers/storage/s3-storage.provider.ts`) with ranged `readObjectHeader(key, maxBytes = 64)` (`Range: bytes=0-63`) to inspect headers without buffering large files into memory.
  - Updated `DocumentsService.confirmUpload` (`src/modules/verification/documents.service.ts`) to reject empty objects, mismatched uploaded `Content-Type` (`MIME_TYPE_MISMATCH`), and spoofed file headers (`FILE_SIGNATURE_MISMATCH`) prior to `markUploaded`.
- **Files Modified:** `src/providers/storage/file-validation.ts`, `src/providers/storage/storage.provider.ts`, `src/providers/storage/s3-storage.provider.ts`, `src/modules/verification/documents.service.ts`
- **Tests Added:** `src/tests/security/phase8b-hardening.test.ts` (signature checks + `confirmUpload` rejection of spoofed `Content-Type` and mismatched magic bytes).
- **Remaining Limitation:** Live Supabase S3 bucket signed upload/download confirmation tests remain gated on real bucket credentials in Phase 8D (`BLOCKED_EXTERNAL_DEPENDENCY`).

### 8B.4 — Sensitive Route Rate Limiting & Redis Fail-Open Degradation

- **Original Risk:** OTP verify, auth callbacks, booking creation, payments, and SOS routes relied only on the 120 req/min API limiter.
- **Code Changes:**
  - Unified limiter construction in `src/middleware/rate-limit.ts` and added dedicated limiters: `createOtpVerifyRateLimiter` (10/10m), `createAuthSensitiveRateLimiter` (20/5m), `createBookingCreateRateLimiter` (15/1m), `createPaymentActionRateLimiter` (20/1m), and `createSosTriggerRateLimiter` (10/5m).
  - Mounted auth limits in `src/app.ts` and domain limits in `bookings.routes.ts`, `payments.routes.ts`, and `sos.routes.ts`.
  - Added Pino structured warning logging on Redis store errors while maintaining explicit `passOnStoreError: true` so temporary Redis outages degrade fail-open rather than causing total API downtime.
- **Files Modified:** `src/middleware/rate-limit.ts`, `src/app.ts`, `src/modules/bookings/bookings.routes.ts`, `src/modules/payments/payments.routes.ts`, `src/modules/sos/sos.routes.ts`
- **Tests Added:** `src/tests/security/phase8b-hardening.test.ts` (`429 RATE_LIMIT_EXCEEDED` verification across OTP verify, auth, booking, payment, and SOS limiters).
- **Remaining Limitation:** Production multi-instance Redis failure-mode chaos testing belongs to Phase 8F.

### 8B.5 — Production API Docs & Diagnostics Protection

- **Original Risk:** `/api/v1/openapi.json`, `/api/v1/docs`, and `/api/v1/system/info` (which exposes active providers and `processRole`) were exposed publicly in production.
- **Code Changes:**
  - Added `EXPOSE_API_DOCS` in `src/config/env.ts` (defaulting to `false` in `production`, `true` in development/test).
  - Updated `src/app.ts` to skip mounting `/openapi.json` and `/docs` when `exposeApiDocs` is false (`404`) and to enforce `requireAuth` + `requirePlatformPermission('platform:observability:read')` on `GET /api/v1/system/info` in `production`, preserving dev/test behavior.
- **Files Modified:** `src/config/env.ts`, `src/app.ts`
- **Tests Added:** `src/tests/security/phase8b-hardening.test.ts` (`404` on `/docs` and `/openapi.json`, `401`/`403`/`200` on `/system/info` in production mode; `200` preserved in development mode).

### 8B.6 — Credential Rotation Readiness

- Documented full credential rotation procedure without exposing any secret values in [PHASE_8_ENVIRONMENT_VARIABLES.md](file:///home/dev/updated-ishaara/ishara-updated-backend/docs/PHASE_8_ENVIRONMENT_VARIABLES.md).
- **Remaining Limitation:** Physical rotation and deletion of `ai-interview-platform-5e3c9-firebase-adminsdk-fbsvc-8048ce6891.json` require operator access to Firebase, Neon, Razorpay, Supabase, Resend, Twilio, and Google Cloud consoles prior to staging deploy.

---

## 2. Phase 8B Verification Summary

See [PHASE_8C_DATABASE_RELIABILITY_REPORT.md](file:///home/dev/updated-ishaara/ishara-updated-backend/docs/PHASE_8C_DATABASE_RELIABILITY_REPORT.md) for the complete post-edit verification command results across `ishara-updated-backend`, `@ishaara/shared-types`, `@ishaara/api-client`, `ishara-web-next`, `agency-dashboard`, and `platform-admin`.
