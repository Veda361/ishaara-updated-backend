# ISHAARA Phase 5 — SOS, Emergency Safety & Notification Dispatch

## Emergency Trigger Policy & Location Fallback

`POST /api/v1/sos` allows authenticated passengers and drivers to raise safety incidents tied to an active or recently completed (within `24h`) booking or journey.

- **Emergency Fallback Policy:** If explicit `bookingId` or `journeyId` is omitted from the payload, the service inspects the user's most recent active (`ACCEPTED` / `CONFIRMED`) booking, active driver journey (`IN_PROGRESS` / `PUBLISHED` / `FULL`), or completed booking within the last 24 hours. Requests from users with zero active or recent trip context fail with `409 NO_ACTIVE_TRIP_FOR_SOS`.
- **Location Permission Never Blocking:** `coordinates` (`latitude`, `longitude`, `accuracyMeters`) are strictly optional. Incidents are created cleanly even when device GPS permissions are denied (`latitude: null, longitude: null`).
- **No Fabricated Emergency Dispatch:** Notification dispatch metadata records configured platform safety, agency manager, and emergency contact counts, setting `externalPoliceDispatched: false`. No police or ambulance contact is claimed unless an integrated dispatch gateway confirms it. No emergency phone numbers are hardcoded.

## SOS State Machine (`src/modules/sos/sos-state-machine.ts`)

```mermaid
stateDiagram-v2
    [*] --> OPEN : Trigger SOS (schedules auto-escalation job)
    OPEN --> ACKNOWLEDGED : Safety role or Agency Admin
    OPEN --> ESCALATED : Distress re-trigger or BullMQ timeout (SOS_ESCALATION_DELAY_SECONDS)
    ACKNOWLEDGED --> ESCALATED
    ESCALATED --> ACKNOWLEDGED
    OPEN --> RESOLVED : Platform safety role only
    ACKNOWLEDGED --> RESOLVED : Platform safety role only
    ESCALATED --> RESOLVED : Platform safety role only
    OPEN --> FALSE_ALARM : Platform safety role only
    ACKNOWLEDGED --> FALSE_ALARM : Platform safety role only
    ESCALATED --> FALSE_ALARM : Platform safety role only
    RESOLVED --> CLOSED : Platform safety role only
```

Every transition records an append-only `SosIncidentHistory` record and `AuditLog` entry. Only platform safety personnel (`User.isPlatformReviewer`, protected by `requirePlatformReviewer`) may resolve, mark false alarm, or close an incident.

## Provider-Independent Notifications (`src/modules/notifications/`)

- Safety alerts (`SOS_*`) bypass non-safety category mutes.
- `NotificationsService.dispatchUserNotification` persists idempotent `NotificationRecord` rows per channel (`IN_APP`, `EMAIL`, `SMS`) and accurately records `DISPATCHED`, `SKIPPED_PREFERENCE`, `SKIPPED_DISABLED`, or `FAILED` without fabricating delivery success when external transports (`EMAIL_PROVIDER`, `SMS_PROVIDER`) are disabled or unconfigured.
