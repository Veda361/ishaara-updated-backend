import type { TrackingSessionStatus } from '../../generated/prisma/enums.js';

export interface ApproximateEtaDto {
  remainingDistanceMeters: number;
  estimatedDurationSeconds: number;
  estimatedArrivalAt: string;
  isApproximate: true;
  providerName: string;
}

export interface LiveLocationSnapshot {
  journeyId: string;
  driverProfileId: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  speedKmh: number | null;
  heading: number | null;
  recordedAt: string;
  updatedAt: string;
  approximateEta: ApproximateEtaDto | null;
}

export interface JourneyTrackingStateDto {
  sessionId: string;
  journeyId: string;
  status: TrackingSessionStatus;
  startedAt: string;
  arrivedAt: string | null;
  completedAt: string | null;
  stoppedAt: string | null;
  expiresAt: string;
  latestLocation: LiveLocationSnapshot | null;
}

export interface LocationHistoryPointDto {
  id: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  speedKmh: number | null;
  heading: number | null;
  recordedAt: string;
}
