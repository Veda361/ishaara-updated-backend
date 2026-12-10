# Phase 3 Journey API Reference

All endpoints are mounted under `/api/v1/journeys` and documented in OpenAPI 3.1 (`/api/v1/openapi.json` & `/api/v1/docs`).

## Driver Journey Endpoints (Authenticated)

| Method  | Path                           | Auth         | Description                                                                                                        |
| ------- | ------------------------------ | ------------ | ------------------------------------------------------------------------------------------------------------------ |
| `POST`  | `/journeys`                    | Session      | Create a `DRAFT` journey after driver/agency/vehicle eligibility and route calculation                             |
| `POST`  | `/journeys/:journeyId/publish` | Owner Driver | Transition `DRAFT -> PUBLISHED`, persist PostGIS `routeGeog`, invalidate search cache, emit `journey.published.v1` |
| `GET`   | `/journeys/me`                 | Driver       | List authenticated driver's journeys (paginated, optional `status` filter)                                         |
| `GET`   | `/journeys/:journeyId`         | Owner Driver | Retrieve full driver-owned journey details                                                                         |
| `PATCH` | `/journeys/:journeyId`         | Owner Driver | Update editable fields (`origin`/`destination`/`departureTime` locked once published)                              |
| `POST`  | `/journeys/:journeyId/cancel`  | Owner Driver | Cancel journey, invalidate search cache, emit `journey.cancelled.v1`                                               |

## Passenger Discovery Endpoints

| Method | Path                         | Rate Limit  | Description                                                                                                 |
| ------ | ---------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------- |
| `POST` | `/journeys/search`           | 30 req/min  | Unified PostGIS + road-route search returning individual & agency journeys with explainable score breakdown |
| `GET`  | `/journeys/:journeyId/route` | 120 req/min | Sanitized public route geometry, schedule, fare, and seat availability (no driver PII)                      |

## Realtime Event Contracts (`src/realtime/events/event-contracts.ts`)

- `journey.published.v1`
- `journey.updated.v1`
- `journey.cancelled.v1`
- `journey.expired.v1`

Events are emitted exclusively to authorized rooms (`journey:{journeyId}`, `driver:{driverId}`, `agency:{agencyId}`) without exposing private agency/driver credentials or PII.
