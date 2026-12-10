import type {
  MatchedJourneyResult,
  MatchScoreBreakdown,
  RoadDetourEvaluation,
  RouteCompatibilityTier,
  SpatialJourneyCandidate,
} from './journey-matching.types.js';

export interface EvaluateCandidateInput {
  candidate: SpatialJourneyCandidate;
  detour: RoadDetourEvaluation;
  desiredDepartureTime: Date;
  departureWindowMinutes: number;
  requestedSeats: number;
  maxPassengerPickupDetourMeters: number;
  maxPassengerDropoffDetourMeters: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function classifyCompatibilityTier(params: {
  pickupCorridorDistanceMeters: number;
  dropoffCorridorDistanceMeters: number;
  maxPickupAllowedMeters: number;
  maxDropoffAllowedMeters: number;
  detour: RoadDetourEvaluation;
  maxDetourMeters: number;
  maxDetourSeconds: number;
}): RouteCompatibilityTier {
  if (!params.detour.available) {
    return 'UNAVAILABLE_ROUTE_CALCULATION';
  }

  if (
    params.pickupCorridorDistanceMeters > params.maxPickupAllowedMeters ||
    params.dropoffCorridorDistanceMeters > params.maxDropoffAllowedMeters
  ) {
    return 'POOR_ROUTE_MATCH';
  }

  if (
    params.detour.additionalDistanceMeters > params.maxDetourMeters ||
    params.detour.additionalDurationSeconds > params.maxDetourSeconds
  ) {
    return 'POOR_ROUTE_MATCH';
  }

  if (
    params.pickupCorridorDistanceMeters <= 300 &&
    params.dropoffCorridorDistanceMeters <= 300 &&
    params.detour.additionalDistanceMeters <= 500
  ) {
    return 'EXACT_ROUTE_MATCH';
  }

  return 'COMPATIBLE_ROUTE';
}

export function computeDeterministicMatchScore(input: EvaluateCandidateInput): MatchScoreBreakdown {
  const { candidate, detour } = input;
  const maxCorridorBudget = Math.max(
    1,
    input.maxPassengerPickupDetourMeters + input.maxPassengerDropoffDetourMeters,
  );
  const corridorSum =
    candidate.pickupCorridorDistanceMeters + candidate.dropoffCorridorDistanceMeters;
  const corridorProximityScore = (1 - clamp01(corridorSum / maxCorridorBudget)) * 20;

  const detourDistBudget = Math.max(1, candidate.maxDetourMeters);
  const detourDistanceScore = detour.available
    ? (1 - clamp01(detour.additionalDistanceMeters / detourDistBudget)) * 25
    : 0;

  const detourTimeBudget = Math.max(1, candidate.maxDetourSeconds);
  const detourTimeScore = detour.available
    ? (1 - clamp01(detour.additionalDurationSeconds / detourTimeBudget)) * 20
    : 0;

  const deltaSeconds =
    Math.abs(candidate.departureTime.getTime() - input.desiredDepartureTime.getTime()) / 1000;
  const windowSeconds = Math.max(60, input.departureWindowMinutes * 60);
  const departureCompatibilityScore = (1 - clamp01(deltaSeconds / windowSeconds)) * 20;

  // Lower fare per km yields a slightly higher score (up to 10 pts)
  const routeKm = Math.max(1, candidate.routeDistanceMeters / 1000);
  const farePerKmMinor = candidate.farePerSeatMinor / routeKm;
  const fareScore = (1 - clamp01(farePerKmMinor / 5000)) * 10;

  const seatRatio = clamp01(candidate.availableSeats / Math.max(1, candidate.publishedSeats));
  const seatAvailabilityScore = seatRatio * 5;

  const totalScore = Number(
    (
      corridorProximityScore +
      detourDistanceScore +
      detourTimeScore +
      departureCompatibilityScore +
      fareScore +
      seatAvailabilityScore
    ).toFixed(2),
  );

  return {
    corridorProximityScore: Number(corridorProximityScore.toFixed(2)),
    detourDistanceScore: Number(detourDistanceScore.toFixed(2)),
    detourTimeScore: Number(detourTimeScore.toFixed(2)),
    departureCompatibilityScore: Number(departureCompatibilityScore.toFixed(2)),
    fareScore: Number(fareScore.toFixed(2)),
    seatAvailabilityScore: Number(seatAvailabilityScore.toFixed(2)),
    totalScore,
  };
}

export class JourneyMatchingService {
  evaluateCandidate(input: EvaluateCandidateInput): MatchedJourneyResult {
    const { candidate, detour } = input;

    const maxPickupAllowed = Math.min(
      input.maxPassengerPickupDetourMeters,
      candidate.maxDetourMeters + candidate.pickupFlexibilityMeters,
    );
    const maxDropoffAllowed = Math.min(
      input.maxPassengerDropoffDetourMeters,
      candidate.maxDetourMeters + candidate.dropoffFlexibilityMeters,
    );

    const compatibilityTier = classifyCompatibilityTier({
      pickupCorridorDistanceMeters: candidate.pickupCorridorDistanceMeters,
      dropoffCorridorDistanceMeters: candidate.dropoffCorridorDistanceMeters,
      maxPickupAllowedMeters: maxPickupAllowed,
      maxDropoffAllowedMeters: maxDropoffAllowed,
      detour,
      maxDetourMeters: candidate.maxDetourMeters,
      maxDetourSeconds: candidate.maxDetourSeconds,
    });

    const scoreBreakdown = computeDeterministicMatchScore(input);
    const departureDeltaMinutes = Math.round(
      Math.abs(candidate.departureTime.getTime() - input.desiredDepartureTime.getTime()) / 60_000,
    );

    return {
      journeyId: candidate.journeyId,
      providerType: candidate.providerType,
      driverDisplayName: candidate.driverDisplayName,
      agencyDisplayName: candidate.agencyDisplayName,
      vehicle: {
        category: candidate.vehicleCategory,
        manufacturer: candidate.vehicleManufacturer,
        model: candidate.vehicleModel,
      },
      route: {
        originLabel: candidate.originLabel,
        destinationLabel: candidate.destinationLabel,
        distanceMeters: candidate.routeDistanceMeters,
        durationSeconds: candidate.routeDurationSeconds,
        geometry: candidate.routeGeoJson,
        routingProviderName: candidate.routingProviderName,
      },
      schedule: {
        departureTime: candidate.departureTime,
        estimatedArrivalTime: candidate.estimatedArrivalTime,
        departureDeltaMinutes,
      },
      seats: {
        availableSeats: candidate.availableSeats,
        publishedSeats: candidate.publishedSeats,
      },
      fare: {
        perSeatMinor: candidate.farePerSeatMinor,
        currency: candidate.currency,
      },
      matching: {
        compatibilityTier,
        pickupCorridorDistanceMeters: Math.round(candidate.pickupCorridorDistanceMeters),
        dropoffCorridorDistanceMeters: Math.round(candidate.dropoffCorridorDistanceMeters),
        estimatedAdditionalDistanceMeters: detour.available
          ? detour.additionalDistanceMeters
          : null,
        estimatedAdditionalDurationSeconds: detour.available
          ? detour.additionalDurationSeconds
          : null,
        score: scoreBreakdown.totalScore,
        scoreBreakdown,
      },
    };
  }

  rankMatches(matches: MatchedJourneyResult[]): MatchedJourneyResult[] {
    const tierOrder: Record<RouteCompatibilityTier, number> = {
      EXACT_ROUTE_MATCH: 0,
      COMPATIBLE_ROUTE: 1,
      POOR_ROUTE_MATCH: 2,
      UNAVAILABLE_ROUTE_CALCULATION: 3,
    };

    return [...matches].sort((a, b) => {
      const tierDiff =
        tierOrder[a.matching.compatibilityTier] - tierOrder[b.matching.compatibilityTier];
      if (tierDiff !== 0) {
        return tierDiff;
      }

      if (b.matching.score !== a.matching.score) {
        return b.matching.score - a.matching.score;
      }

      const detourA = a.matching.estimatedAdditionalDistanceMeters ?? Number.MAX_SAFE_INTEGER;
      const detourB = b.matching.estimatedAdditionalDistanceMeters ?? Number.MAX_SAFE_INTEGER;
      if (detourA !== detourB) {
        return detourA - detourB;
      }

      const depDiff = a.schedule.departureTime.getTime() - b.schedule.departureTime.getTime();
      if (depDiff !== 0) {
        return depDiff;
      }

      return a.journeyId.localeCompare(b.journeyId);
    });
  }
}

export const journeyMatchingService = new JourneyMatchingService();
