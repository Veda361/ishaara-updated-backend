# ISHAARA Phase 5 — Post-Journey Ratings & Reviews

## Domain Guarantees (`src/modules/ratings/`)

- **Completion Gate:** Only `BookingStatus.COMPLETED` bookings can be rated (`409 BOOKING_NOT_COMPLETED` before completion).
- **Bidirectional, Server-Derived Roles:**
  - `PASSENGER_TO_DRIVER`: derived automatically when authenticated actor matches `booking.passengerUserId`.
  - `DRIVER_TO_PASSENGER`: derived automatically when authenticated actor matches `booking.journey.driverProfile.userId`.
  - Unrelated users receive `403 RATING_ACCESS_DENIED`.
- **Single Rating Per Direction & Anti-Self-Rating:** Enforced via PostgreSQL unique constraint `@@unique([bookingId, raterUserId, direction])` (`409 DUPLICATE_RATING`) and explicit `SELF_RATING_NOT_ALLOWED` guard.
- **Database Integrity & Sanitization:** Score constrained to integer `1..5` both by Zod and PostgreSQL `CHECK (score >= 1 AND score <= 5)`. Review text is sanitized through `sanitizeMessageContent` (HTML-escaped, script-blocked, max 1000 chars).
- **Server-Computed Aggregates:** `GET /api/v1/ratings/users/:userId` computes `averageScore`, `totalRatings`, and `breakdown` directly via PostgreSQL `aggregate` / `groupBy` over `PUBLISHED` ratings. Privacy controls return only reviewer first names—never email addresses, phone numbers, or account metadata.
- **Moderation:** `POST /api/v1/ratings/:ratingId/report` flags a review (`REPORTED`) with `AuditLog` (`ratings.reported`).
