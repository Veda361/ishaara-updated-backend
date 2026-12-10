# Security Baseline

1. **HTTP Headers (`helmet`)**: Applied globally to harden response headers and suppress `X-Powered-By`.
2. **CORS Allowlisting**: Strictly checks `Origin` against `CORS_ALLOWED_ORIGINS`; rejects wildcard `*` in production via Zod startup validation.
3. **Cookie Security**: Better Auth cookies use `HttpOnly`, `SameSite=Lax`, and `Secure` in production (`NODE_ENV=production`).
4. **Rate Limiting & OTP Abuse Protection**: Redis-backed rate limiting (`express-rate-limit` + `rate-limit-redis`) enforces general API quotas (120 req/min) and strict OTP dispatch throttling (5 req/10 min on `/api/v1/auth/phone-number/send-otp`).
5. **Input Validation**: Every body, query, and path parameter is validated using Zod (`validateRequest`) before reaching domain logic; JSON body size is capped at `1mb`.
6. **Privilege Escalation Prevention**: `globalRole` is configured with `input: false` in Better Auth; clients cannot specify roles during signup.
7. **Agency Resource Isolation**: `createRequireAgencyContext` validates `agencyId` UUIDs and verifies active `AgencyMembership` rows on every agency-scoped request.
8. **Webhook Signature Verification**: `verifyHmacSignature` (`src/shared/utils/webhook-signature.ts`) uses `crypto.timingSafeEqual` for constant-time HMAC verification.
9. **Secret & Log Hygiene**: Secrets fail fast at startup via `src/config/env.ts`; Pino redacts authorization headers, cookies, OTPs, tokens, and secrets; `console-dev` SMS provider is blocked from production execution.
10. **File Uploads (Architecture)**: Future uploads will use short-lived pre-signed object storage URLs (`StorageProvider`) with strict MIME-type and byte-size limits rather than buffering binary uploads through Express memory.

