import type {
  JourneyProviderType,
  JourneyStatus,
  VehicleCategory,
} from '../../generated/prisma/enums.js';
import type { GeoJsonLineString } from '../../providers/maps/geojson.js';

export interface PublicJourneyRouteView {
  journeyId: string;
  providerType: JourneyProviderType;
  status: JourneyStatus;
  originLabel: string;
  destinationLabel: string;
  routeGeoJson: GeoJsonLineString | null;
  routeDistanceMeters: number | null;
  routeDurationSeconds: number | null;
  routingProviderName: string | null;
  departureTime: Date;
  estimatedArrivalTime: Date | null;
  availableSeats: number;
  publishedSeats: number;
  farePerSeatMinor: number;
  currency: string;
  vehicle: {
    category: VehicleCategory;
    manufacturer: string;
    model: string;
  };
}
