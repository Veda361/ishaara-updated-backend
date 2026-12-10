# Journey Matching Algorithm & Deterministic Ranking

## Compatibility Classification (`classifyCompatibilityTier`)

1. `EXACT_ROUTE_MATCH`: `pickupCorridorDistanceMeters <= 300`, `dropoffCorridorDistanceMeters <= 300`, and `additionalDistanceMeters <= 500`.
2. `COMPATIBLE_ROUTE`: within passenger and journey corridor flexibility (`min(passengerMax, maxDetourMeters + flexibilityMeters)`) AND within `maxDetourMeters` + `maxDetourSeconds`.
3. `POOR_ROUTE_MATCH`: exceeds corridor or detour thresholds (excluded from search results).
4. `UNAVAILABLE_ROUTE_CALCULATION`: routing provider call failed (never treated as exact/compatible).

## Deterministic Scoring Formula (0–100 Points)

- **Corridor Proximity (`20` pts):** `20 * (1 - clamp01((pickupCorridor + dropoffCorridor) / (maxPickup + maxDropoff)))`
- **Additional Road Distance (`25` pts):** `25 * (1 - clamp01(additionalDistanceMeters / maxDetourMeters))`
- **Additional Travel Time (`20` pts):** `20 * (1 - clamp01(additionalDurationSeconds / maxDetourSeconds))`
- **Departure Time Compatibility (`20` pts):** `20 * (1 - clamp01(|departureTime - desiredDeparture| / departureWindow))`
- **Fare Competitiveness (`10` pts):** `10 * (1 - clamp01(farePerKmMinor / 5000))`
- **Seat Headroom (`5` pts):** `5 * (availableSeats / publishedSeats)`

## Tie-Breaking Order

`compatibilityTier` -> `score DESC` -> `estimatedAdditionalDistanceMeters ASC` -> `departureTime ASC` -> `journeyId ASC`.
