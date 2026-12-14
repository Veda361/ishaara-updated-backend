# ISHAARA — Phase 7D Security Review

**Phase:** 7D — Passenger Live End-to-End Backend Integration  
**Scope:** Backend Checkout Alignment, Shared Validation Contracts, Passenger Web App (`ishara-web-next`)

---

## 1. Security Controls Implemented & Verified

### 1.1 Secrets Isolation (Payment & Firebase Push)

- **Razorpay:** `PaymentsService.createPaymentOrder` exposes only `checkout: { providerName, publicKey }` (`env.PAYMENT_PUBLIC_KEY` when `PAYMENT_PROVIDER=razorpay`). `PAYMENT_SECRET_KEY` and `PAYMENT_WEBHOOK_SECRET` are strictly restricted to server-side HMAC verification (`RazorpayPaymentProvider`) and never serialized in HTTP payloads or `NEXT_PUBLIC_*` frontend variables.
- **Firebase Web Push:** `GET /api/v1/notifications/push-config` returns only non-secret public Firebase Web SDK fields and the public `vapidKey`. Firebase Admin service account JSON (`FCM_SERVICE_ACCOUNT_PATH`) remains strictly on the backend.

### 1.2 Authoritative Financial & Booking State Enforcement

- **No Fake Browser Payments:** `PaymentMethodScreen` rejects `order.isMock === true` or missing Razorpay `checkout.publicKey` and never synthesizes payment success. Order confirmation navigates to `PaymentSuccessScreen` only after `POST /api/v1/payments/verify` or authoritative `GET /api/v1/payments/:paymentId` capture (`status === 'CAPTURED'`).
- **Booking State Gates:** Checkout can only be initiated when `booking.backendStatus === 'ACCEPTED'`. Demo status advancement buttons (`Simulate Accept`, `Simulate Arriving`, `Start Demo Trip`, `Mark Completed`) and mock `advanceBookingStatus` callbacks were removed from Passenger production UI.
- **No Client-Computed Fares:** Display totals strictly convert server-computed `farePerSeatMinor`, `subtotalMinor`, `platformFeeMinor`, and `totalAmountMinor`.

### 1.3 Removal of Mock Business Data & Browser Storage Persistence

- Removed `ishara-web-next/src/features/passenger/data/mockPassengerData.ts`, `MOCK_AVAILABLE_RIDES`, `INITIAL_PASSENGER_BOOKINGS`, `MOCK_WALLET_BALANCE_INR`, `MOCK_RIDE_HISTORY_ENTRIES`, and `INITIAL_PASSENGER_NOTIFICATIONS`.
- Replaced with coordinate-backed static campus lookup `CAMPUS_STOPS` and `REVIEW_FEEDBACK_TAGS` (`src/features/passenger/data/campusCatalog.ts`).
- Removed `window.sessionStorage` persistence of Passenger bookings, rides, notifications, safety reports, and SOS state from `usePassenger.tsx`; all state now hydrates from authenticated Better Auth backend calls and resets cleanly on logout.

### 1.4 Ownership, IDOR & Realtime Room Isolation

- Verified via `phase7d-passenger-checkout.test.ts` and `phase5-security.test.ts` that creating payment orders for another passenger's booking returns `403 PAYMENT_ACCESS_DENIED`, unauthenticated accesses return `401`, and tampered Razorpay HMAC signatures fail cryptographic verification.
- Socket.IO client connections use `withCredentials: true` (cookie-based Better Auth session) and fail closed when `room:join` rejects unauthorized `journey:*`, `booking:*`, `conversation:*`, or `sos:*` rooms.

### 1.5 Deep Link Sanitization & SOS Accuracy Disclosure

- Notification and service worker deep-link resolution (`resolveSafePassengerRoute` and `public/firebase-messaging-sw.js`) restricts navigation strictly to internal `/passenger/*` paths, rejecting protocol-relative (`//evil.com`) and dangerous URI schemes (`javascript:...`, `data:...`, CR/LF).
- SOS workflows never require browser geolocation permission before submission and disclose `externalPoliceDispatched: false` explicitly so passengers always see accurate emergency contact / direct dialer (`112` / `100`) guidance without simulated dispatch claims.
