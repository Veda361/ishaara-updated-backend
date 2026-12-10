# ISHAARA Backend — Phase 6 Notification Providers & Device Tokens

## 1. Provider Adapters Implemented

1. **Resend Email (`EMAIL_PROVIDER=resend`):** Implemented `ResendEmailProvider` via the official `resend` SDK (`^6.43.1`). Validates `EMAIL_API_KEY` + `EMAIL_FROM` at startup and marks `DISPATCHED` only after Resend returns a confirmed email `id`.
2. **Twilio SMS (`SMS_PROVIDER=twilio`):** Implemented `TwilioSmsProvider` via Twilio's Messages REST endpoint with HTTP Basic Auth and `8s` timeout. Validates `SMS_TWILIO_ACCOUNT_SID` and auth token at startup and returns `delivered: true` only when Twilio returns a 2xx `sid`.
3. **Firebase Cloud Messaging HTTP v1 (`PUSH_PROVIDER=fcm|hybrid`):** Implemented `FcmPushProvider` signing RS256 Google Service Account JWT assertions, exchanging OAuth2 access tokens cleanly with expiry caching, and delivering Android/Web payloads to `fcm.googleapis.com/v1`.
4. **Apple Push Notification Service (`PUSH_PROVIDER=apns|hybrid`):** Implemented `ApnsPushProvider` signing ES256 JWT tokens over HTTP/2 (`node:http2`) against APNs production or sandbox endpoints (`APNS_USE_SANDBOX`).

All `disabled` and dev-only `console-dev` providers remain intact for offline/development environments. No external provider is marked delivered without an affirmative gateway response.

---

## 2. Device Token Security & Delivery Analytics

- **Registration (`POST /api/v1/notifications/device-tokens`):** Computes SHA-256 `tokenHash` for uniqueness, stores `PushDeviceToken` scoped to the authenticated `userId`, audits registration, and returns only masked `tokenPreview` (`***last4`).
- **Listing (`GET /api/v1/notifications/device-tokens`):** Never selects raw `deviceToken`.
- **Revocation (`DELETE /api/v1/notifications/device-tokens/:tokenId`):** Enforces ownership (`userId`) so no user can revoke another user's token.
- **Delivery Analytics (`GET /api/v1/notifications/analytics`):** Restricted to `platform:analytics:read` / `platform:observability:read`, grouping `NotificationRecord` outcomes by channel, status, and provider.
