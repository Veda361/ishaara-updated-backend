# API Reference (Phase 1 Foundation)

Interactive OpenAPI 3.1 documentation is generated at runtime via `@asteasolutions/zod-to-openapi` and served by Swagger UI:

- **OpenAPI JSON Spec:** `GET /api/v1/openapi.json`
- **Swagger UI:** `GET /api/v1/docs`

## Implemented Foundation Endpoints

| Method | Path                   | Auth        | Description                                                                           |
| ------ | ---------------------- | ----------- | ------------------------------------------------------------------------------------- |
| `GET`  | `/health`              | Public      | Liveness probe returning service metadata and uptime                                  |
| `GET`  | `/health/ready`        | Public      | Readiness probe verifying PostgreSQL and Redis connectivity                           |
| `GET`  | `/api/v1/system/info`  | Public      | Non-sensitive runtime & provider status summary                                       |
| `GET`  | `/api/v1/openapi.json` | Public      | OpenAPI 3.1 JSON specification                                                        |
| `GET`  | `/api/v1/docs`         | Public      | Swagger UI documentation portal                                                       |
| `*`    | `/api/v1/auth/*`       | Better Auth | Better Auth session & Phone OTP endpoints (OTP delivery requires configured provider) |

Unfinished domain module routes (`users`, `journeys`, `bookings`, `payments`, `agencies`, `sos`, etc.) are intentionally unregistered until implemented in Phase 2+.
