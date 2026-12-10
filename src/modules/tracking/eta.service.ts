import { createMapsProvider } from '../../config/providers.js';
import { logger } from '../../config/logger.js';
import { geoJsonLineStringSchema, haversineDistanceMeters } from '../../providers/maps/geojson.js';
import type { MapsProvider } from '../../providers/maps/maps.provider.js';
import type { Coordinates } from '../../shared/validators/common.schemas.js';
import { trackingRedisStore, type TrackingRedisStore } from './tracking.store.js';
import type { ApproximateEtaDto } from './tracking.types.js';

export function computeRouteGeometryRemainingDistanceMeters(
  current: Coordinates,
  routeGeoJson: unknown,
): number | null {
  const parsed = geoJsonLineStringSchema.safeParse(routeGeoJson);
  if (!parsed.success) {
    return null;
  }

  const coords = parsed.data.coordinates;
  let nearestIdx = 0;
  let nearestDist = Number.POSITIVE_INFINITY;

  for (let i = 0; i < coords.length; i += 1) {
    const point = coords[i];
    if (!point) continue;
    const dist = haversineDistanceMeters(current, {
      latitude: point[1],
      longitude: point[0],
    });
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestIdx = i;
    }
  }

  let remainingMeters = nearestDist;
  for (let i = nearestIdx; i < coords.length - 1; i += 1) {
    const a = coords[i];
    const b = coords[i + 1];
    if (!a || !b) continue;
    remainingMeters += haversineDistanceMeters(
      { latitude: a[1], longitude: a[0] },
      { latitude: b[1], longitude: b[0] },
    );
  }

  return Math.max(0, Math.round(remainingMeters));
}

export class TrackingEtaService {
  constructor(
    private readonly getMapsProvider: () => MapsProvider = createMapsProvider,
    private readonly store: TrackingRedisStore = trackingRedisStore,
  ) {}

  async computeApproximateEta(params: {
    journeyId: string;
    current: Coordinates;
    destination: Coordinates;
    routeGeoJson: unknown;
    baseRouteDistanceMeters: number | null;
    baseRouteDurationSeconds: number | null;
    speedKmh?: number;
  }): Promise<ApproximateEtaDto | null> {
    const cacheKey = `${params.journeyId}:${params.current.latitude.toFixed(3)}:${params.current.longitude.toFixed(3)}`;
    const cached = await this.store.getCachedEta<ApproximateEtaDto>(cacheKey);
    if (cached) {
      return cached;
    }

    const mapsProvider = this.getMapsProvider();
    if (mapsProvider.name !== 'disabled') {
      try {
        const route = await mapsProvider.calculateRoute(params.current, params.destination);
        const eta: ApproximateEtaDto = {
          remainingDistanceMeters: route.distanceMeters,
          estimatedDurationSeconds: route.durationSeconds,
          estimatedArrivalAt: new Date(Date.now() + route.durationSeconds * 1000).toISOString(),
          isApproximate: true,
          providerName: route.providerName,
        };
        await this.store.setCachedEta(cacheKey, eta);
        return eta;
      } catch (error) {
        logger.warn(
          { err: error, journeyId: params.journeyId, provider: mapsProvider.name },
          'Routing ETA call failed; falling back to saved journey geometry progress',
        );
      }
    }

    // Only estimate from persisted road route geometry when available; never fabricate ETA without geometry.
    const remainingDistanceMeters = computeRouteGeometryRemainingDistanceMeters(
      params.current,
      params.routeGeoJson,
    );
    if (remainingDistanceMeters === null) {
      return null;
    }

    const fallbackAvgMetersPerSecond =
      params.baseRouteDistanceMeters &&
      params.baseRouteDurationSeconds &&
      params.baseRouteDurationSeconds > 0
        ? Math.max(5, params.baseRouteDistanceMeters / params.baseRouteDurationSeconds)
        : params.speedKmh && params.speedKmh >= 10
          ? params.speedKmh / 3.6
          : 11.11; // ~40 km/h urban-highway baseline when geometry exists

    const estimatedDurationSeconds = Math.max(
      30,
      Math.round(remainingDistanceMeters / fallbackAvgMetersPerSecond),
    );

    const eta: ApproximateEtaDto = {
      remainingDistanceMeters,
      estimatedDurationSeconds,
      estimatedArrivalAt: new Date(Date.now() + estimatedDurationSeconds * 1000).toISOString(),
      isApproximate: true,
      providerName: 'saved-route-geometry',
    };

    await this.store.setCachedEta(cacheKey, eta);
    return eta;
  }
}

export const trackingEtaService = new TrackingEtaService();
