# ISHAARA Payment Architecture (Phase 4)

## Provider-Independent Gateway Contract

`src/providers/payments/payment.provider.ts` defines the `PaymentProvider` interface implemented by:

- `DisabledPaymentProvider` (`PAYMENT_PROVIDER=disabled`) — fails safely with `503 PAYMENT_UNAVAILABLE`.
- `MockPaymentProvider` (`PAYMENT_PROVIDER=mock-dev`) — strictly restricted to `development` and `test` environments (throws at construction and order creation if `NODE_ENV=production`). Uses HMAC-SHA256 signatures over `${providerOrderId}|${providerPaymentId}` and raw webhook payloads, marking all records `isMock: true`.
- `RazorpayPaymentProvider` (`PAYMENT_PROVIDER=razorpay`) — REST adapter implementing Basic Auth order creation, HMAC signature verification (`timingSafeEqual`), Refunds API integration, status reconciliation, and signed webhook parsing. Configured only when `PAYMENT_SECRET_KEY` and `PAYMENT_WEBHOOK_SECRET` are provided.

> **Important:** `MockPaymentProvider` is strictly a simulator for development and automated testing. No live external gateway transactions have been executed in this phase because merchant credentials are not configured in this workspace.

## Authoritative Verification & Webhook Rules

1. **Server-Side Payment Creation**: `POST /api/v1/payments/orders` verifies the authenticated passenger owns an `ACCEPTED`, unexpired booking and creates an idempotent `PaymentTransaction` (`CREATED`) using `booking.totalAmountMinor`.
2. **Never Trust Client Status**: `POST /api/v1/payments/verify` verifies `providerOrderId === payment.providerOrderId`, prevents replay across orders via unique `providerPaymentId`, verifies the gateway cryptographic signature via `PaymentProvider.verifyPayment`, and asserts amount and currency equality before transitioning booking & reservation to `CONFIRMED`.
3. **Raw-Body Webhook Ingestion**: `src/app.ts` preserves `req.rawBody` inside `express.json({ verify })`. `POST /api/v1/payments/webhooks/:provider` rejects invalid or missing HMAC signatures with `401 INVALID_WEBHOOK_SIGNATURE` and guarantees once-only processing via unique `payment_webhook_events.providerEventId` (`PaymentWebhookStatus.IGNORED` on duplicate deliveries).
4. **Reconciliation Worker**: New orders schedule a delayed `payment-reconciliation` BullMQ job (`60s` delay) to poll `PaymentProvider.getPaymentStatus` if webhook/client verification has not yet settled.
