# External Provider Abstractions

All external third-party integrations live under `src/providers/` behind explicit TypeScript interfaces and factory functions (`src/config/providers.ts`).

| Provider Domain       | Interface                      | Supported Config Values                      | Phase 1 Behavior                                                   |
| --------------------- | ------------------------------ | -------------------------------------------- | ------------------------------------------------------------------ |
| SMS / OTP             | `SmsProvider`                  | `disabled`, `console-dev`, `twilio`, `msg91` | `console-dev` allowed in dev/test only; `disabled` rejects cleanly |
| Email                 | `EmailProvider`                | `disabled`, `smtp`, `resend`, `ses`          | `DisabledEmailProvider` until credentials configured               |
| Payments              | `PaymentProvider`              | `disabled`, `razorpay`, `stripe`             | `DisabledPaymentProvider` + HMAC verification utility ready        |
| Maps & Routing        | `MapsProvider`                 | `disabled`, `google`, `mapbox`               | `DisabledMapsProvider`                                             |
| Document Verification | `DocumentVerificationProvider` | `disabled`, `digilocker`                     | `DisabledDocumentVerificationProvider`                             |
| Object Storage        | `StorageProvider`              | `disabled`, `s3`, `minio`                    | `DisabledStorageProvider`                                          |
| Push Notifications    | `NotificationProvider`         | `disabled`                                   | `DisabledNotificationProvider`                                     |
