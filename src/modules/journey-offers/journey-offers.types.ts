import type { JourneyProviderType, JourneyStatus } from '../../generated/prisma/enums.js';
import type { GeoJsonLineString } from '../../providers/maps/geojson.js';

export interface JourneyOfferView {
  id: string;
  driverProfileId: string;
  agencyId: string | null;
  vehicleId: string;
  providerType: JourneyProviderType;
  originLabel: string;
  originLatitude: number;
  originLongitude: number;
  destinationLabel: string;
  destinationLatitude: number;
  destinationLongitude: number;
  routeGeoJson: GeoJsonLineString | null;
  routePolyline: string | null;
  routeDistanceMeters: number | null;
  routeDurationSeconds: number | null;
  routingProviderName: string | null;
  departureTime: Date;
  estimatedArrivalTime: Date | null;
  totalVehicleCapacity: number;
  publishedSeats: number;
  reservedSeats: number;
  availableSeats: number;
  farePerSeatMinor: number;
  currency: string;
  maxDetourMeters: number;
  maxDetourSeconds: number;
  pickupFlexibilityMeters: number;
  dropoffFlexibilityMeters: number;
  status: JourneyStatus;
  publishedAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  expiredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface JourneyPublishingContext {
  userId: string;
  driverProfile: {
    id: string;
    isPlatformApproved: boolean;
    workflowStatus: string;
  };
  vehicle: {
    id: string;
    agencyId: string | null;
    ownerDriverProfileId: string | null;
    seatingCapacity: number;
    verificationStatus: string;
    operationalStatus: string;
    isActive: boolean;
  };
  agencyContext: {
    agencyId: string;
    agencyIsActive: boolean;
    agencyWorkflowStatus: string;
    agencyOperationalStatus: string;
    membershipIsActive: boolean;
    membershipStatus: string;
    agencyDriverIsActive: boolean;
    agencyDriverApprovalStatus: string;
    canPublishJourneys: boolean;
    hasActiveVehicleAssignment: boolean;
  } | null;
}
