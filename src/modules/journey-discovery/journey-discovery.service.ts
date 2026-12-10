import { createMapsProvider } from '../../config/providers.js';
import { logger } from '../../config/logger.js';
import { haversineDistanceMeters } from '../../providers/maps/geojson.js';
import type { MapsProvider } from '../../providers/maps/maps.provider.js';
import {
  BadRequestError,
  NotFoundError,
  ServiceUnavailableError,
} from '../../shared/errors/app-error.js';
import {
  journeyMatchingService,
  type JourneyMatchingService,
} from '../journey-matching/journey-matching.service.js';
import type {
  MatchedJourneyResult,
  RoadDetourEvaluation,
  SpatialJourneyCandidate,
} from '../journey-matching/journey-matching.types.js';
import {
  hashSearchFingerprint,
  journeySearchCache,
  type JourneySearchCache,
} from './journey-cache.service.js';
import {
  prismaJourneyDiscoveryRepository,
  type JourneyDiscoveryRepository,
} from './journey-discovery.repository.js';
import type { SearchJourneysInput } from './journey-discovery.schema.js';
import type { PublicJourneyRouteView } from './journey-discovery.types.js';

const MAX_DETOUR_EVALUATIONS_PER_SEARCH = 25;

export interface SearchJourneysResponse {
  items: MatchedJourneyResult[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  routingMode: string;
}

export class JourneyDiscoveryService {
  constructor(
    private readonly repo: JourneyDiscoveryRepository = prismaJourneyDiscoveryRepository,
    private readonly matching: JourneyMatchingService = journeyMatchingService,
    private readonly getMapsProvider: () => MapsProvider = createMapsProvider,
    private readonly cache: JourneySearchCache = journeySearchCache,
  ) {}

  private async evaluateDetour(
    candidate: SpatialJourneyCandidate,
    input: SearchJourneysInput,
    mapsProvider: MapsProvider,
  ): Promise<RoadDetourEvaluation> {
    if (mapsProvider.name === 'disabled') {
      throw new ServiceUnavailableError(
        'Routing provider is disabled; cannot verify road-route compatibility',
        [],
        'ROUTING_UNAVAILABLE',
      );
    }

    const detourCacheKey = hashSearchFingerprint({
      journeyId: candidate.journeyId,
      pickupLat: Number(input.pickup.latitude.toFixed(4)),
      pickupLng: Number(input.pickup.longitude.toFixed(4)),
      destLat: Number(input.destination.latitude.toFixed(4)),
      destLng: Number(input.destination.longitude.toFixed(4)),
      provider: mapsProvider.name,
    });

    const cached = await this.cache.getCachedDetour<RoadDetourEvaluation>(detourCacheKey);
    if (cached) {
      return cached;
    }

    const calculated = await mapsProvider.calculatePickupAndDropoffDetour({
      journeyOrigin: {
        latitude: candidate.originLatitude,
        longitude: candidate.originLongitude,
      },
      journeyDestination: {
        latitude: candidate.destinationLatitude,
        longitude: candidate.destinationLongitude,
      },
      baseDistanceMeters: candidate.routeDistanceMeters,
      baseDurationSeconds: candidate.routeDurationSeconds,
      passengerPickup: input.pickup,
      passengerDropoff: input.destination,
    });

    const result: RoadDetourEvaluation = {
      available: true,
      additionalDistanceMeters: calculated.additionalDistanceMeters,
      additionalDurationSeconds: calculated.additionalDurationSeconds,
      providerName: calculated.providerName,
      isMock: calculated.isMock,
    };

    await this.cache.setCachedDetour(detourCacheKey, result);
    return result;
  }

  async searchJourneys(input: SearchJourneysInput): Promise<SearchJourneysResponse> {
    const tripDistance = haversineDistanceMeters(input.pickup, input.destination);
    if (tripDistance < 100) {
      throw new BadRequestError(
        'Pickup and destination must be at least 100 meters apart',
        [],
        'INVALID_SEARCH_SPAN',
      );
    }

    const mapsProvider = this.getMapsProvider();
    if (mapsProvider.name === 'disabled') {
      throw new ServiceUnavailableError(
        'Routing provider is disabled; cannot perform road-route compatibility discovery',
        [],
        'ROUTING_UNAVAILABLE',
      );
    }

    const fingerprint = hashSearchFingerprint(input);
    const cachedSearch = await this.cache.getCachedSearch<SearchJourneysResponse>(fingerprint);
    if (cachedSearch) {
      return cachedSearch;
    }

    const desiredDeparture = new Date(input.departureTime);
    const windowMs = input.departureWindowMinutes * 60_000;
    const windowStart = new Date(desiredDeparture.getTime() - windowMs);
    const windowEnd = new Date(desiredDeparture.getTime() + windowMs);

    const startTimeMs = performance.now();
    const candidates = await this.repo.findSpatialCandidates({
      pickupLatitude: input.pickup.latitude,
      pickupLongitude: input.pickup.longitude,
      destinationLatitude: input.destination.latitude,
      destinationLongitude: input.destination.longitude,
      windowStart,
      windowEnd,
      passengerCount: input.passengerCount,
      maxPickupDetourMeters: input.maxPickupDetourMeters,
      maxDestinationDetourMeters: input.maxDestinationDetourMeters,
      ...(input.vehicleCategories ? { vehicleCategories: input.vehicleCategories } : {}),
      ...(input.maxFarePerSeatMinor !== undefined
        ? { maxFarePerSeatMinor: input.maxFarePerSeatMinor }
        : {}),
      candidateLimit: MAX_DETOUR_EVALUATIONS_PER_SEARCH,
    });

    const boundedCandidates = candidates.slice(0, MAX_DETOUR_EVALUATIONS_PER_SEARCH);

    const evaluated = await Promise.all(
      boundedCandidates.map(async (candidate) => {
        let detour: RoadDetourEvaluation;
        try {
          detour = await this.evaluateDetour(candidate, input, mapsProvider);
        } catch (error) {
          if (error instanceof ServiceUnavailableError && mapsProvider.name === 'disabled') {
            throw error;
          }
          detour = {
            available: false,
            additionalDistanceMeters: Number.MAX_SAFE_INTEGER,
            additionalDurationSeconds: Number.MAX_SAFE_INTEGER,
            providerName: mapsProvider.name,
            isMock: mapsProvider.isMock,
          };
        }

        return this.matching.evaluateCandidate({
          candidate,
          detour,
          desiredDepartureTime: desiredDeparture,
          departureWindowMinutes: input.departureWindowMinutes,
          requestedSeats: input.passengerCount,
          maxPassengerPickupDetourMeters: input.maxPickupDetourMeters,
          maxPassengerDropoffDetourMeters: input.maxDestinationDetourMeters,
        });
      }),
    );

    const compatible = evaluated.filter(
      (item) =>
        item.matching.compatibilityTier === 'EXACT_ROUTE_MATCH' ||
        item.matching.compatibilityTier === 'COMPATIBLE_ROUTE',
    );
    const ranked = this.matching.rankMatches(compatible);

    const total = ranked.length;
    const offset = (input.page - 1) * input.limit;
    const items = ranked.slice(offset, offset + input.limit);

    // Privacy-aware telemetry: log counts and timing only, never precise coordinates
    logger.info(
      {
        candidateCount: boundedCandidates.length,
        compatibleCount: total,
        elapsedMs: Math.round(performance.now() - startTimeMs),
        routingMode: mapsProvider.name,
      },
      'Journey discovery search executed',
    );

    const response: SearchJourneysResponse = {
      items,
      total,
      page: input.page,
      limit: input.limit,
      totalPages: Math.max(1, Math.ceil(total / input.limit)),
      routingMode: mapsProvider.name,
    };

    await this.cache.setCachedSearch(fingerprint, response);
    return response;
  }

  async getPublicJourneyRoute(journeyId: string): Promise<PublicJourneyRouteView> {
    const route = await this.repo.findPublicRouteById(journeyId);
    if (!route) {
      throw new NotFoundError('Published journey not found', 'JOURNEY_NOT_FOUND');
    }
    return route;
  }
}

export const journeyDiscoveryService = new JourneyDiscoveryService();
