import type { JourneyProviderType, VehicleCategory } from '../../generated/prisma/enums.js';
import type { GeoJsonLineString } from '../../providers/maps/geojson.js';

export type RouteCompatibilityTier =
  'EXACT_ROUTE_MATCH' | 'COMPATIBLE_ROUTE' | 'POOR_ROUTE_MATCH' | 'UNAVAILABLE_ROUTE_CALCULATION';

export interface SpatialJourneyCandidate {
  journeyId: string;
  providerType: JourneyProviderType;
  driverDisplayName: string;
  agencyDisplayName: string | null;
  vehicleCategory: VehicleCategory;
  vehicleManufacturer: string;
  vehicleModel: string;
  originLabel: string;
  originLatitude: number;
  originLongitude: number;
  destinationLabel: string;
  destinationLatitude: number;
  destinationLongitude: number;
  routeGeoJson: GeoJsonLineString | null;
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  routingProviderName: string | null;
  departureTime: Date;
  estimatedArrivalTime: Date | null;
  availableSeats: number;
  publishedSeats: number;
  farePerSeatMinor: number;
  currency: string;
  maxDetourMeters: number;
  maxDetourSeconds: number;
  pickupFlexibilityMeters: number;
  dropoffFlexibilityMeters: number;
  pickupCorridorDistanceMeters: number;
  dropoffCorridorDistanceMeters: number;
}

export interface RoadDetourEvaluation {
  available: boolean;
  additionalDistanceMeters: number;
  additionalDurationSeconds: number;
  providerName: string;
  isMock: boolean;
}

export interface MatchScoreBreakdown {
  corridorProximityScore: number;
  detourDistanceScore: number;
  detourTimeScore: number;
  departureCompatibilityScore: number;
  fareScore: number;
  seatAvailabilityScore: number;
  totalScore: number;
}

export interface MatchedJourneyResult {
  journeyId: string;
  providerType: JourneyProviderType;
  driverDisplayName: string;
  agencyDisplayName: string | null;
  vehicle: {
    category: VehicleCategory;
    manufacturer: string;
    model: string;
  };
  route: {
    originLabel: string;
    destinationLabel: string;
    distanceMeters: number;
    durationSeconds: number;
    geometry: GeoJsonLineString | null;
    routingProviderName: string | null;
  };
  schedule: {
    departureTime: Date;
    estimatedArrivalTime: Date | null;
    departureDeltaMinutes: number;
  };
  seats: {
    availableSeats: number;
    publishedSeats: number;
  };
  fare: {
    perSeatMinor: number;
    currency: string;
  };
  matching: {
    compatibilityTier: RouteCompatibilityTier;
    pickupCorridorDistanceMeters: number;
    dropoffCorridorDistanceMeters: number;
    estimatedAdditionalDistanceMeters: number | null;
    estimatedAdditionalDurationSeconds: number | null;
    score: number;
    scoreBreakdown: MatchScoreBreakdown;
  };
}
