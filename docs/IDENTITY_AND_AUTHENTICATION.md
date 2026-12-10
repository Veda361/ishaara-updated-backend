# Identity and Authentication (Phase 2)

## Authentication Authority

ISHAARA uses **Better Auth (`1.7.30`)** mounted at `/api/v1/auth/*` before Express JSON body parsing. There is no secondary or independent session system.

## Supported Authentication Flows

1. **Phone Number + OTP (`phoneNumber` plugin)**
   - 6-digit OTPs, 5-minute TTL (`expiresIn: 300`), max 3 verification attempts (`allowedAttempts: 3`).
   - E.164 phone number validation (`e164PhoneSchema`).
   - Redis-backed resend cooldown (`OTP_RESEND_COOLDOWN_SECONDS`, default `60`s) plus `express-rate-limit` throttling (`5 req / 10 min`) on `/api/v1/auth/phone-number/send-otp`.
   - SMS provider abstraction (`SmsProvider`): `console-dev` is strictly blocked from `NODE_ENV=production`; `twilio` / `msg91` adapters require credentials in `SMS_API_KEY`.
2. **Google OAuth (`socialProviders.google`)**
   - Enabled automatically when both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are provided.
   - Allowed origins enforced via `CORS_ALLOWED_ORIGINS` (`trustedOrigins`).
3. **Email Verification**
   - Configured via `emailVerification.sendVerificationEmail` using `EmailProvider`; logs a safe warning without faking delivery when `EMAIL_PROVIDER=disabled`.

## Session & Account Lifecycle

- Sessions use `HttpOnly`, `SameSite=Lax`, and `Secure` (in production) cookies (`cookiePrefix: 'ishaara'`).
- **Role Safety:** `globalRole`, `accountStatus`, `isActive`, and `isPlatformReviewer` are marked `input: false` in Better Auth and omitted from self-service profile update schemas (`PATCH /api/v1/users/me`).
- **Session Management (`/api/v1/users/me/sessions`):** Users can list active non-expired sessions (without exposing raw tokens) and revoke individual owned sessions.
- **Deactivation & Deletion Foundation:** `POST /api/v1/users/me/deactivate` (`DEACTIVATED`) and `POST /api/v1/users/me/request-deletion` (`PENDING_DELETION`) set `isActive = false`, delete all active user sessions in a PostgreSQL transaction, and emit `AuditLog` + `ACCOUNT_LIFECYCLE` email jobs.
