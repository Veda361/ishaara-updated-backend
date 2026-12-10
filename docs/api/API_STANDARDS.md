# API Standards

## Versioning & Base Path

- All business and documentation APIs are versioned under `/api/v1` (configurable via `API_PREFIX`).
- Infrastructure probes live at root: `GET /health` and `GET /health/ready`.
- Better Auth endpoints live under `/api/v1/auth/*` and are mounted before JSON body-parsing middleware.

## Standardized Response Envelopes

### Success Response

```json
{
  "success": true,
  "message": "Operation completed successfully",
  "data": {},
  "meta": {
    "requestId": "9f8c2e12-..."
  }
}
```

Paginated endpoints include `meta.pagination`:

```json
{
  "page": 1,
  "limit": 20,
  "total": 42,
  "totalPages": 3
}
```

### Error Response

```json
{
  "success": false,
  "message": "Request validation failed",
  "error": {
    "code": "VALIDATION_ERROR",
    "details": [
      {
        "field": "body.phoneNumber",
        "message": "Phone number must be in E.164 format",
        "code": "invalid_format"
      }
    ]
  },
  "meta": {
    "requestId": "9f8c2e12-..."
  }
}
```

## HTTP Status & Error Rules

- `400` (`BAD_REQUEST`, `INVALID_JSON`): Malformed syntax or invalid structural parameters.
- `401` (`UNAUTHORIZED`): Missing or invalid Better Auth session.
- `403` (`FORBIDDEN`, `ACCOUNT_INACTIVE`, `CORS_DENIED`): Insufficient permissions or cross-agency access attempt.
- `404` (`NOT_FOUND`, `ROUTE_NOT_FOUND`): Missing entity or unregistered route.
- `409` (`CONFLICT`): Optimistic lock / state conflict (e.g., seat capacity exhausted).
- `422` (`VALIDATION_ERROR`): Zod input schema failure.
- `429` (`RATE_LIMIT_EXCEEDED`): API or OTP rate limit exceeded.
- `501` (`NOT_IMPLEMENTED`): Explicit placeholder status if an endpoint is reserved.
- `503` (`SERVICE_UNAVAILABLE`): Dependency outage during readiness check.

Production responses never expose stack traces or non-operational exception messages.

