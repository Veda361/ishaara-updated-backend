import { ServiceUnavailableError } from '../../shared/errors/app-error.js';
import type { Coordinates } from '../../shared/validators/common.schemas.js';
import type { GeoJsonLineString } from './geojson.js';

export interface RouteAlternative {
  distanceMeters: number;
  durationSeconds: number;
  geometry: GeoJsonLineString;
  encodedPolyline?: string;
}

export interface RouteCalculationResult {
  providerName: string;
  isMock: boolean;
  distanceMeters: number;
  durationSeconds: number;
  geometry: GeoJsonLineString;
  encodedPolyline?: string;
  alternatives?: RouteAlternative[];
}

export interface DetourCalculationInput {
  journeyOrigin: Coordinates;
  journeyDestination: Coordinates;
  baseDistanceMeters: number;
  baseDurationSeconds: number;
  passengerPickup: Coordinates;
  passengerDropoff: Coordinates;
}

export interface DetourCalculationResult {
  providerName: string;
  isMock: boolean;
  totalDetourRouteDistanceMeters: number;
  totalDetourRouteDurationSeconds: number;
  additionalDistanceMeters: number;
  additionalDurationSeconds: number;
  pickupLegDistanceMeters: number;
  dropoffLegDistanceMeters: number;
}

export interface MapsProvider {
  readonly name: string;
  readonly isMock: boolean;
  calculateRoute(
    origin: Coordinates,
    destination: Coordinates,
    waypoints?: Coordinates[],
  ): Promise<RouteCalculationResult>;
  calculatePickupAndDropoffDetour(input: DetourCalculationInput): Promise<DetourCalculationResult>;
}

export class DisabledMapsProvider implements MapsProvider {
  public readonly name = 'disabled';
  public readonly isMock = false;

  calculateRoute(
    _origin: Coordinates,
    _destination: Coordinates,
    _waypoints?: Coordinates[],
  ): Promise<RouteCalculationResult> {
    return Promise.reject(
      new ServiceUnavailableError(
        'Routing provider is disabled. Configure MAPS_PROVIDER and MAPS_API_KEY.',
        [],
        'ROUTING_UNAVAILABLE',
      ),
    );
  }

  calculatePickupAndDropoffDetour(
    _input: DetourCalculationInput,
  ): Promise<DetourCalculationResult> {
    return Promise.reject(
      new ServiceUnavailableError(
        'Routing provider is disabled. Configure MAPS_PROVIDER and MAPS_API_KEY.',
        [],
        'ROUTING_UNAVAILABLE',
      ),
    );
  }
}
