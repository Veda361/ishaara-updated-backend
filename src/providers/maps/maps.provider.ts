import type { Coordinates } from '../../shared/validators/common.schemas.js';

export interface RouteEstimate {
  distanceMeters: number;
  durationSeconds: number;
  encodedPolyline?: string;
}

export interface MapsProvider {
  readonly name: string;
  estimateRoute(origin: Coordinates, destination: Coordinates): Promise<RouteEstimate>;
}

export class DisabledMapsProvider implements MapsProvider {
  public readonly name = 'disabled';

  estimateRoute(_origin: Coordinates, _destination: Coordinates): Promise<RouteEstimate> {
    return Promise.reject(
      new Error('Maps provider is disabled. Configure MAPS_PROVIDER and MAPS_API_KEY.'),
    );
  }
}

