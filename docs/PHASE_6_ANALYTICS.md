# ISHAARA Backend — Phase 6 Analytics & Reporting

## 1. Aggregation Architecture

- Executed inside PostgreSQL via parameterized `$queryRaw` queries — zero full-table loads into application memory.
- Supports date-range filtering (`from`, `to`), IANA timezone validation (`timezone` verified via `Intl.DateTimeFormat` before SQL `AT TIME ZONE`), and currency filtering (`currency`).

---

## 2. Metric Definitions

- **DAU / WAU / MAU:** Distinct active users over 1-day, 7-day, and 30-day rolling windows across sessions, bookings, and messaging activity.
- **Growth & Trends:** Daily bucketed counts for passengers, approved/registered drivers, agencies, non-draft published journeys, and SOS incidents.
- **Booking & Journey Ratios:**
  - `bookingConversionRate = confirmedOrCompletedBookings / totalBookings`
  - `journeyCompletionRate = completedJourneys / totalJourneys`
  - `paymentSuccessRate = capturedCount / totalAttempts`
  - `refundRate = succeededRefunds / capturedCount`
- **Financial Separation:** Reports `grossBookingValueMinor`, `capturedPaymentsMinor`, `refundsTotalMinor`, `platformCommissionRevenueMinor`, and `outstandingPayablesMinor` (`driverPayablesMinor`, `agencyPayablesMinor`) as distinct metrics.
- **Paginated Reports:** `/analytics/platform/drivers/utilization` & `/analytics/platform/agencies/performance`.
- **Tenant-Safe Agency Analytics (`GET /analytics/agency/overview`):** Enforces `createRequireAgencyContext([AGENCY_OWNER, AGENCY_MANAGER])` and queries solely by authenticated `agencyContext.agencyId`.
