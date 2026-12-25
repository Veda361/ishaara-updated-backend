import { z } from 'zod';
import { logger } from '../../config/logger.js';
import { ServiceUnavailableError } from '../../shared/errors/app-error.js';
import type { Coordinates } from '../../shared/validators/common.schemas.js';
import {
  decodeEncodedPolyline,
  haversineDistanceMeters,
  validateGeoJsonLineString,
  type GeoJsonLineString,
} from './geojson.js';
import type {
  DetourCalculationInput,
  DetourCalculationResult,
  MapsProvider,
  RouteCalculationResult,
} from './maps.provider.js';

const ROAD_TORTUOSITY_FACTOR = 1.25;
const AVG_URBAN_SPEED_MPS = 11.5; // ~41.4 km/h

/**
 * Development & test-only deterministic routing simulator.
 * Strictly blocked in production environments.
 */
export class DevMockMapsProvider implements MapsProvider {
  public readonly name = 'mock-dev';
  public readonly isMock = true;

  constructor(private readonly environment: string) {
    if (environment === 'production') {
      throw new Error('DevMockMapsProvider is strictly forbidden in production');
    }
  }

  private buildInterpolatedLine(points: Coordinates[]): GeoJsonLineString {
    const coords: Array<[number, number]> = [];
    for (let i = 0; i < points.length - 1; i += 1) {
      const start = points[i];
      const end = points[i + 1];
      if (!start || !end) {
        continue;
      }
      const steps = 4;
      for (let step = 0; step < steps; step += 1) {
        const t = step / steps;
        coords.push([
          Number((start.longitude + (end.longitude - start.longitude) * t).toFixed(6)),
          Number((start.latitude + (end.latitude - start.latitude) * t).toFixed(6)),
        ]);
      }
    }
    const last = points[points.length - 1];
    if (last) {
      coords.push([Number(last.longitude.toFixed(6)), Number(last.latitude.toFixed(6))]);
    }
    return validateGeoJsonLineString({ type: 'LineString', coordinates: coords });
  }

  calculateRoute(
    origin: Coordinates,
    destination: Coordinates,
    waypoints: Coordinates[] = [],
  ): Promise<RouteCalculationResult> {
    if (this.environment === 'production') {
      return Promise.reject(new Error('DevMockMapsProvider cannot run in production'));
    }

    const points = [origin, ...waypoints, destination];
    let totalStraightMeters = 0;
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      if (a && b) {
        totalStraightMeters += haversineDistanceMeters(a, b);
      }
    }

    const distanceMeters = Math.max(100, Math.round(totalStraightMeters * ROAD_TORTUOSITY_FACTOR));
    const durationSeconds = Math.max(60, Math.round(distanceMeters / AVG_URBAN_SPEED_MPS));
    const geometry = this.buildInterpolatedLine(points);

    return Promise.resolve({
      providerName: this.name,
      isMock: true,
      distanceMeters,
      durationSeconds,
      geometry,
    });
  }

  async calculatePickupAndDropoffDetour(
    input: DetourCalculationInput,
  ): Promise<DetourCalculationResult> {
    const withWaypoints = await this.calculateRoute(input.journeyOrigin, input.journeyDestination, [
      input.passengerPickup,
      input.passengerDropoff,
    ]);

    const pickupLegDistanceMeters = Math.round(
      haversineDistanceMeters(input.journeyOrigin, input.passengerPickup) * ROAD_TORTUOSITY_FACTOR,
    );
    const dropoffLegDistanceMeters = Math.round(
      haversineDistanceMeters(input.passengerDropoff, input.journeyDestination) *
        ROAD_TORTUOSITY_FACTOR,
    );

    const additionalDistanceMeters = Math.max(
      0,
      withWaypoints.distanceMeters - input.baseDistanceMeters,
    );
    const additionalDurationSeconds = Math.max(
      0,
      withWaypoints.durationSeconds - input.baseDurationSeconds,
    );

    return {
      providerName: this.name,
      isMock: true,
      totalDetourRouteDistanceMeters: withWaypoints.distanceMeters,
      totalDetourRouteDurationSeconds: withWaypoints.durationSeconds,
      additionalDistanceMeters,
      additionalDurationSeconds,
      pickupLegDistanceMeters,
      dropoffLegDistanceMeters,
    };
  }
}

async function fetchJsonWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  maxRetries = 2,
): Promise<unknown> {
  let lastStatus: number | undefined;
  let lastErrorName: string | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timer);

      if (response.status === 401 || response.status === 403) {
        throw new ServiceUnavailableError(
          'Routing provider rejected server credentials or API restrictions',
          [],
          'MAPS_AUTH_FAILED',
        );
      }

      if (response.status >= 500 || response.status === 429) {
        lastStatus = response.status;
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
          continue;
        }
        if (response.status === 429) {
          throw new ServiceUnavailableError(
            'Routing provider quota limit exceeded',
            [],
            'MAPS_QUOTA_EXCEEDED',
          );
        }
      }

      if (!response.ok) {
        throw new ServiceUnavailableError(
          `Routing provider rejected request (HTTP ${response.status})`,
          [],
          'ROUTING_PROVIDER_ERROR',
        );
      }

      return await response.json();
    } catch (error) {
      clearTimeout(timer);
      if (error instanceof ServiceUnavailableError) {
        throw error;
      }
      lastErrorName = error instanceof Error ? error.name : 'UnknownError';
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
      }
    }
  }

  logger.error(
    { status: lastStatus, errorName: lastErrorName },
    'External routing provider request failed after retries',
  );
  if (lastErrorName === 'AbortError') {
    throw new ServiceUnavailableError('Routing provider request timed out', [], 'MAPS_TIMEOUT');
  }
  throw new ServiceUnavailableError(
    'Routing provider temporarily unavailable',
    [],
    'ROUTING_UNAVAILABLE',
  );
}

const googleRoutesResponseSchema = z.object({
  routes: z
    .array(
      z.object({
        distanceMeters: z.number().nonnegative(),
        duration: z.string().regex(/^\d+s$/),
        polyline: z.object({
          encodedPolyline: z.string().min(2),
        }),
      }),
    )
    .min(1),
});

export class GoogleMapsProvider implements MapsProvider {
  public readonly name = 'google';
  public readonly isMock = false;

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs: number,
  ) {}

  async calculateRoute(
    origin: Coordinates,
    destination: Coordinates,
    waypoints: Coordinates[] = [],
  ): Promise<RouteCalculationResult> {
    const body = {
      origin: { location: { latLng: { latitude: origin.latitude, longitude: origin.longitude } } },
      destination: {
        location: { latLng: { latitude: destination.latitude, longitude: destination.longitude } },
      },
      intermediates: waypoints.map((wp) => ({
        location: { latLng: { latitude: wp.latitude, longitude: wp.longitude } },
      })),
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_AWARE',
      computeAlternativeRoutes: waypoints.length === 0,
    };

    const raw = await fetchJsonWithRetry(
      'https://routes.googleapis.com/directions/v2:computeRoutes',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.apiKey,
          'X-Goog-FieldMask':
            'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
        },
        body: JSON.stringify(body),
      },
      this.timeoutMs,
    );

    const parsed = googleRoutesResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ServiceUnavailableError(
        'Invalid response from Google Routes API',
        [],
        'ROUTING_PROVIDER_ERROR',
      );
    }

    const primary = parsed.data.routes[0];
    if (!primary) {
      throw new ServiceUnavailableError(
        'No route found by Google Routes API',
        [],
        'NO_ROUTE_FOUND',
      );
    }

    const parseDuration = (dur: string) => Number.parseInt(dur.slice(0, -1), 10);
    return {
      providerName: this.name,
      isMock: false,
      distanceMeters: Math.round(primary.distanceMeters),
      durationSeconds: parseDuration(primary.duration),
      geometry: decodeEncodedPolyline(primary.polyline.encodedPolyline),
      encodedPolyline: primary.polyline.encodedPolyline,
      alternatives: parsed.data.routes.slice(1).map((alt) => ({
        distanceMeters: Math.round(alt.distanceMeters),
        durationSeconds: parseDuration(alt.duration),
        geometry: decodeEncodedPolyline(alt.polyline.encodedPolyline),
        encodedPolyline: alt.polyline.encodedPolyline,
      })),
    };
  }

  async calculatePickupAndDropoffDetour(
    input: DetourCalculationInput,
  ): Promise<DetourCalculationResult> {
    const withWaypoints = await this.calculateRoute(input.journeyOrigin, input.journeyDestination, [
      input.passengerPickup,
      input.passengerDropoff,
    ]);

    return {
      providerName: this.name,
      isMock: false,
      totalDetourRouteDistanceMeters: withWaypoints.distanceMeters,
      totalDetourRouteDurationSeconds: withWaypoints.durationSeconds,
      additionalDistanceMeters: Math.max(
        0,
        withWaypoints.distanceMeters - input.baseDistanceMeters,
      ),
      additionalDurationSeconds: Math.max(
        0,
        withWaypoints.durationSeconds - input.baseDurationSeconds,
      ),
      pickupLegDistanceMeters: 0,
      dropoffLegDistanceMeters: 0,
    };
  }
}

const mapboxDirectionsResponseSchema = z.object({
  routes: z
    .array(
      z.object({
        distance: z.number().nonnegative(),
        duration: z.number().nonnegative(),
        geometry: z.object({
          type: z.literal('LineString'),
          coordinates: z.array(z.tuple([z.number(), z.number()])).min(2),
        }),
      }),
    )
    .min(1),
});

export class MapboxMapsProvider implements MapsProvider {
  public readonly name = 'mapbox';
  public readonly isMock = false;

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs: number,
  ) {}

  async calculateRoute(
    origin: Coordinates,
    destination: Coordinates,
    waypoints: Coordinates[] = [],
  ): Promise<RouteCalculationResult> {
    const coords = [origin, ...waypoints, destination]
      .map((p) => `${p.longitude},${p.latitude}`)
      .join(';');
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${coords}?geometries=geojson&overview=full&alternatives=${waypoints.length === 0 ? 'true' : 'false'}&access_token=${encodeURIComponent(this.apiKey)}`;

    const raw = await fetchJsonWithRetry(url, { method: 'GET' }, this.timeoutMs);
    const parsed = mapboxDirectionsResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ServiceUnavailableError(
        'Invalid response from Mapbox Directions API',
        [],
        'ROUTING_PROVIDER_ERROR',
      );
    }

    const primary = parsed.data.routes[0];
    if (!primary) {
      throw new ServiceUnavailableError('No route found by Mapbox API', [], 'NO_ROUTE_FOUND');
    }

    return {
      providerName: this.name,
      isMock: false,
      distanceMeters: Math.round(primary.distance),
      durationSeconds: Math.round(primary.duration),
      geometry: validateGeoJsonLineString(primary.geometry),
      alternatives: parsed.data.routes.slice(1).map((alt) => ({
        distanceMeters: Math.round(alt.distance),
        durationSeconds: Math.round(alt.duration),
        geometry: validateGeoJsonLineString(alt.geometry),
      })),
    };
  }

  async calculatePickupAndDropoffDetour(
    input: DetourCalculationInput,
  ): Promise<DetourCalculationResult> {
    const withWaypoints = await this.calculateRoute(input.journeyOrigin, input.journeyDestination, [
      input.passengerPickup,
      input.passengerDropoff,
    ]);

    return {
      providerName: this.name,
      isMock: false,
      totalDetourRouteDistanceMeters: withWaypoints.distanceMeters,
      totalDetourRouteDurationSeconds: withWaypoints.durationSeconds,
      additionalDistanceMeters: Math.max(
        0,
        withWaypoints.distanceMeters - input.baseDistanceMeters,
      ),
      additionalDurationSeconds: Math.max(
        0,
        withWaypoints.durationSeconds - input.baseDurationSeconds,
      ),
      pickupLegDistanceMeters: 0,
      dropoffLegDistanceMeters: 0,
    };
  }
}
