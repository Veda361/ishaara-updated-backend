# ISHAARA — Environment Variables & Credential Rotation Guide

**Scope:** Unified Backend (`ishara-updated-backend`), Passenger/Driver Web (`ishara-web-next`), Agency Owner Dashboard (`agency-dashboard`), and Platform Admin Dashboard (`platform-admin`).  
**Security Policy:** Never commit `.env`, `.env.local`, `.env.test.local`, or raw service-account JSON keys to Git or Docker images. Production values must come from a secret manager or orchestrator runtime injection.

---

## 1. Backend Environment Variables (`ishara-updated-backend`)

### Core Application, Database & Pooling

| Variable                        | Req  | Dev Format                    | Staging / Production Requirement                                                               | Secret  | Rotation Impact                                            |
| ------------------------------- | ---- | ----------------------------- | ---------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------- |
| `NODE_ENV`                      | Req  | `development`                 | `production`                                                                                   | No      | N/A                                                        |
| `PORT`                          | Opt  | `3001`                        | `3001` (or platform port)                                                                      | No      | N/A                                                        |
| `API_PREFIX`                    | Opt  | `/api/v1`                     | `/api/v1`                                                                                      | No      | N/A                                                        |
| `APP_URL`                       | Req  | `http://localhost:3001`       | Mandatory `https://` non-localhost origin                                                      | No      | N/A                                                        |
| `DATABASE_URL`                  | Req  | `postgresql://.../ishaara_db` | TLS PostgreSQL (Neon pooled endpoint supported)                                                | **Yes** | Rotate DB role password; roll API & worker deploys         |
| `DATABASE_URL_UNPOOLED`         | Cond | Direct Postgres URI           | Mandatory direct unpooled Postgres URI when `DATABASE_URL` uses `-pooler.` or `pgbouncer=true` | **Yes** | Rotate alongside `DATABASE_URL`; used by Prisma migrations |
| `DB_POOL_MAX`                   | Opt  | `20`                          | `10–50` per API/worker instance (`1..100`)                                                     | No      | Tune with DB max connections                               |
| `DB_POOL_IDLE_TIMEOUT_MS`       | Opt  | `30000`                       | `30000`                                                                                        | No      | N/A                                                        |
| `DB_POOL_CONNECTION_TIMEOUT_MS` | Opt  | `5000`                        | `5000`                                                                                         | No      | N/A                                                        |
| `DB_STATEMENT_TIMEOUT_MS`       | Opt  | `15000`                       | `10000–20000`                                                                                  | No      | Guards runaway queries                                     |
| `DB_QUERY_TIMEOUT_MS`           | Opt  | `15000`                       | `15000`                                                                                        | No      | Client-side `pg` timer                                     |
| `DB_TRANSACTION_TIMEOUT_MS`     | Opt  | `10000`                       | `10000`                                                                                        | No      | Interactive `$transaction` limit                           |
| `DB_TRANSACTION_MAX_WAIT_MS`    | Opt  | `5000`                        | `5000`                                                                                         | No      | Pool acquire wait for transactions                         |
| `DB_LOCK_TIMEOUT_MS`            | Opt  | `5000`                        | `3000–5000`                                                                                    | No      | Row lock wait limit                                        |
| `REDIS_URL`                     | Req  | `redis://localhost:6379`      | TLS `rediss://` endpoint                                                                       | **Yes** | Rotate Redis ACL/password; reconnect API + workers         |

### Authentication, Cookies, CORS & Docs Exposure

| Variable                                    | Req        | Dev Format                  | Staging / Production Requirement                                                           | Secret      | Notes                                              |
| ------------------------------------------- | ---------- | --------------------------- | ------------------------------------------------------------------------------------------ | ----------- | -------------------------------------------------- |
| `BETTER_AUTH_SECRET`                        | Req        | 32+ random chars            | Cryptographically random 64-hex string (`openssl rand -hex 32`); placeholder rejected      | **Yes**     | Rotating invalidates active sessions               |
| `BETTER_AUTH_URL`                           | Req        | `http://localhost:3001`     | Mandatory `https://` non-localhost origin                                                  | No          | Must match external API URL                        |
| `AUTH_COOKIE_SAME_SITE`                     | Opt        | `lax`                       | `lax` (same parent site) or `none` (cross-site HTTPS)                                      | No          | `none` rejected over HTTP                          |
| `AUTH_COOKIE_DOMAIN`                        | Opt        | empty                       | Optional parent domain (e.g. `.ishaara.app`, no scheme/port)                               | No          | Shared across subdomains when configured           |
| `AUTH_SESSION_COOKIE_CACHE_ENABLED`         | Opt        | `false`                     | Keep `false` so revocations/suspensions apply immediately                                  | No          | Defaults to `false`                                |
| `CORS_ALLOWED_ORIGINS`                      | Req (prod) | `http://localhost:3000,...` | Mandatory explicit comma-separated `https://` origins; wildcard `*` and localhost rejected | No          | Synced to Better Auth `trustedOrigins` & Socket.IO |
| `EXPOSE_API_DOCS`                           | Opt        | `true`                      | Defaults to `false` in `production`; leave `false`                                         | No          | Gates `/api/v1/docs` & `/api/v1/openapi.json`      |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Cond       | empty or OAuth pair         | Valid Google OAuth 2.0 client pair (both required if set)                                  | Secret only | Revoke/recreate in Google Cloud Console            |

### External Providers & Runtime Controls

| Variable                                                                                                                                                                               | Req        | Dev Value                   | Production Requirement                                                    | Secret                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------------- | ------------------------------------------------------------------------- | ---------------------------- |
| `SMS_PROVIDER`                                                                                                                                                                         | Opt        | `console-dev`               | `twilio` or `msg91` (`console-dev` rejected)                              | No                           |
| `SMS_API_KEY`, `SMS_TWILIO_ACCOUNT_SID`, `SMS_TWILIO_AUTH_TOKEN`, `SMS_TWILIO_FROM`, `SMS_SENDER_ID`                                                                                   | Cond       | empty                       | Required for `twilio` / `msg91`                                           | **Yes** (tokens/keys)        |
| `EMAIL_PROVIDER`, `EMAIL_FROM`, `EMAIL_API_KEY`                                                                                                                                        | Cond       | `disabled`                  | `resend` / `smtp` / `ses` + API key                                       | **Yes** (`EMAIL_API_KEY`)    |
| `PUSH_PROVIDER`                                                                                                                                                                        | Opt        | `disabled`                  | `fcm` / `apns` / `hybrid`                                                 | No                           |
| `FCM_SERVICE_ACCOUNT_PATH` or `FCM_PROJECT_ID`+`FCM_CLIENT_EMAIL`+`FCM_PRIVATE_KEY`                                                                                                    | Cond       | empty                       | Inline env vars preferred in containers; never bake JSON keys into images | **Yes** (`FCM_PRIVATE_KEY`)  |
| `FIREBASE_WEB_*`, `FIREBASE_WEB_VAPID_KEY`                                                                                                                                             | Opt        | empty                       | Non-secret public Firebase Web SDK fields returned to authorized browsers | No (public SDK)              |
| `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `APNS_PRIVATE_KEY`, `APNS_USE_SANDBOX`                                                                                                | Cond       | empty / `true`              | Required if iOS APNs enabled; `APNS_USE_SANDBOX=false` in prod            | **Yes** (`APNS_PRIVATE_KEY`) |
| `STORAGE_PROVIDER`, `STORAGE_BUCKET`, `STORAGE_REGION`, `STORAGE_ENDPOINT`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_SIGNED_URL_EXPIRES_IN`, `STORAGE_MAX_FILE_SIZE_BYTES` | Cond       | `disabled` / `300` / `10MB` | `supabase` or `s3` + private bucket credentials                           | **Yes** (access/secret keys) |
| `MAPS_PROVIDER`, `MAPS_API_KEY`, `MAPS_TIMEOUT_MS`                                                                                                                                     | Req (prod) | `mock-dev` / `5000`         | `google` or `mapbox` + `MAPS_API_KEY` (`mock-dev` rejected)               | **Yes**                      |
| `PAYMENT_PROVIDER`, `PAYMENT_PUBLIC_KEY`, `PAYMENT_SECRET_KEY`, `PAYMENT_WEBHOOK_SECRET`                                                                                               | Req (prod) | `mock-dev`                  | `razorpay` or `stripe` + live/sandbox keys (`mock-dev` rejected)          | Secret + Webhook             |
| `PROCESS_ROLE`, `WORKER_HEARTBEAT_INTERVAL_SECONDS`, `LOG_LEVEL`, retention vars                                                                                                       | Opt        | `all` / `30` / `info`       | Split `api` + `worker` roles in production                                | No                           |

---

## 2. Frontend Public Environment Variables

| App                | Variables                                                                                                                                     | Production Rule                                                                                                                                            | Secret?                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `ishara-web-next`  | `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_MAPS_API_KEY`, `NEXT_PUBLIC_ENABLE_MOCK_AUTH` | `NEXT_PUBLIC_API_BASE_URL` must be configured (`resolvePublicApiBaseUrl` fails fast in production when missing); keep `NEXT_PUBLIC_ENABLE_MOCK_AUTH=false` | **Never place backend secrets in `NEXT_PUBLIC_*`** |
| `agency-dashboard` | `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_BASE_URL`                                                                                             | Must point to HTTPS backend API URL at build/runtime                                                                                                       | No                                                 |
| `platform-admin`   | `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_BASE_URL`                                                                                             | Must point to HTTPS backend API URL at build/runtime                                                                                                       | No                                                 |

---

## 3. Credential Rotation Readiness Checklist (Phase 8B.6)

All credentials used during earlier local development must be treated as exposed and rotated before staging/production cutover:

1. **Firebase Admin SDK & Web Push (`FCM_*`, `FIREBASE_WEB_VAPID_KEY`):**
   - Generate a fresh private key in Firebase Console → Project Settings → Service Accounts; revoke/delete the old key matching `ai-interview-platform-5e3c9-firebase-adminsdk-*.json` and remove the local JSON file from disk.
   - Inject `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, and `FCM_PRIVATE_KEY` into the runtime secret manager; rotate Web Push VAPID pair if required before client rollout.
2. **Neon PostgreSQL (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`):**
   - Rotate the PostgreSQL password in Neon Console; update both pooled (`-pooler`) and unpooled secrets simultaneously; restart API, Worker, and migration runners.
3. **Better Auth (`BETTER_AUTH_SECRET`):**
   - Generate a new 64-char hex secret (`openssl rand -hex 32`); deploy atomically (active cookies invalidate cleanly and re-authenticate).
4. **Razorpay (`PAYMENT_PUBLIC_KEY`, `PAYMENT_SECRET_KEY`, `PAYMENT_WEBHOOK_SECRET`):**
   - Issue new API keys and webhook signing secret in Razorpay Dashboard; verify webhook HMAC validation on staging before retiring the previous webhook secret.
5. **Supabase S3 Storage (`STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`):**
   - Create fresh S3 access keys in Supabase Storage settings, roll API containers, then revoke old access key IDs.
6. **Communication & Maps (`EMAIL_API_KEY` Resend, `SMS_TWILIO_AUTH_TOKEN` / `SMS_API_KEY`, `MAPS_API_KEY`, `GOOGLE_CLIENT_SECRET`):**
   - Generate replacement keys/tokens in each provider dashboard with domain/IP/HTTP-referrer restrictions enabled, update secret manager entries, verify health, and revoke legacy keys.
