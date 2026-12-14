import {
  databaseReliabilityConfig,
  prisma,
  runWithBoundedTransaction,
} from '../../config/database.js';
import { Prisma } from '../../generated/prisma/client.js';
import type {
  JourneyProviderType,
  JourneyStatus,
  VehicleCategory,
} from '../../generated/prisma/enums.js';
import type { GeoJsonLineString } from '../../providers/maps/geojson.js';
import type { SpatialJourneyCandidate } from '../journey-matching/journey-matching.types.js';
import type { PublicJourneyRouteView } from './journey-discovery.types.js';

export interface SpatialSearchQuery {
  pickupLatitude: number;
  pickupLongitude: number;
  destinationLatitude: number;
  destinationLongitude: number;
  windowStart: Date;
  windowEnd: Date;
  passengerCount: number;
  maxPickupDetourMeters: number;
  maxDestinationDetourMeters: number;
  vehicleCategories?: VehicleCategory[];
  maxFarePerSeatMinor?: number;
  candidateLimit?: number;
}

export interface JourneyDiscoveryRepository {
  findSpatialCandidates(query: SpatialSearchQuery): Promise<SpatialJourneyCandidate[]>;
  findPublicRouteById(journeyId: string): Promise<PublicJourneyRouteView | null>;
}

interface RawSpatialRow {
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
  routeGeoJson: Prisma.JsonValue | null;
  routeDistanceMeters: number | null;
  routeDurationSeconds: number | null;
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

export const prismaJourneyDiscoveryRepository: JourneyDiscoveryRepository = {
  async findSpatialCandidates(query: SpatialSearchQuery): Promise<SpatialJourneyCandidate[]> {
    const candidateLimit = query.candidateLimit ?? 50;
    const vehicleCategoryFilter =
      query.vehicleCategories && query.vehicleCategories.length > 0
        ? Prisma.sql`AND v."category"::text IN (${Prisma.join(query.vehicleCategories)})`
        : Prisma.empty;
    const maxFareFilter =
      query.maxFarePerSeatMinor !== undefined
        ? Prisma.sql`AND j."farePerSeatMinor" <= ${query.maxFarePerSeatMinor}`
        : Prisma.empty;

    const spatialStatementTimeoutMs = Math.min(
      databaseReliabilityConfig.statementTimeoutMs,
      10_000,
    );
    const rows = await runWithBoundedTransaction(
      (tx) => tx.$queryRaw<RawSpatialRow[]>`
      WITH spatial_candidates AS (
        SELECT
          j."id" AS "journeyId",
          j."providerType" AS "providerType",
          SPLIT_PART(u."name", ' ', 1) AS "driverDisplayName",
          CASE
            WHEN j."providerType" = 'AGENCY' THEN COALESCE(a."displayName", a."name")
            ELSE NULL
          END AS "agencyDisplayName",
          v."category" AS "vehicleCategory",
          v."manufacturer" AS "vehicleManufacturer",
          v."model" AS "vehicleModel",
          j."originLabel" AS "originLabel",
          j."originLatitude" AS "originLatitude",
          j."originLongitude" AS "originLongitude",
          j."destinationLabel" AS "destinationLabel",
          j."destinationLatitude" AS "destinationLatitude",
          j."destinationLongitude" AS "destinationLongitude",
          j."routeGeoJson" AS "routeGeoJson",
          j."routeDistanceMeters" AS "routeDistanceMeters",
          j."routeDurationSeconds" AS "routeDurationSeconds",
          j."routingProviderName" AS "routingProviderName",
          j."departureTime" AS "departureTime",
          j."estimatedArrivalTime" AS "estimatedArrivalTime",
          j."availableSeats" AS "availableSeats",
          j."publishedSeats" AS "publishedSeats",
          j."farePerSeatMinor" AS "farePerSeatMinor",
          j."currency" AS "currency",
          j."maxDetourMeters" AS "maxDetourMeters",
          j."maxDetourSeconds" AS "maxDetourSeconds",
          j."pickupFlexibilityMeters" AS "pickupFlexibilityMeters",
          j."dropoffFlexibilityMeters" AS "dropoffFlexibilityMeters",
          ST_Distance(
            j."routeGeog",
            ST_SetSRID(ST_MakePoint(${query.pickupLongitude}, ${query.pickupLatitude}), 4326)::geography
          ) AS "pickupCorridorDistanceMeters",
          ST_Distance(
            j."routeGeog",
            ST_SetSRID(ST_MakePoint(${query.destinationLongitude}, ${query.destinationLatitude}), 4326)::geography
          ) AS "dropoffCorridorDistanceMeters"
        FROM "journey_offers" j
        INNER JOIN "driver_profiles" dp ON dp."id" = j."driverProfileId"
        INNER JOIN "users" u ON u."id" = dp."userId"
        INNER JOIN "vehicles" v ON v."id" = j."vehicleId"
        LEFT JOIN "agencies" a ON a."id" = j."agencyId"
        LEFT JOIN "agency_drivers" ad
          ON ad."agencyId" = j."agencyId"
          AND ad."driverProfileId" = j."driverProfileId"
        WHERE j."status" = 'PUBLISHED'
          AND j."departureTime" > NOW()
          AND j."departureTime" >= ${query.windowStart}
          AND j."departureTime" <= ${query.windowEnd}
          AND j."availableSeats" >= ${query.passengerCount}
          AND j."routeGeog" IS NOT NULL
          AND u."isActive" = true
          AND u."accountStatus" = 'ACTIVE'
          AND v."isActive" = true
          AND v."verificationStatus" = 'APPROVED'
          AND v."operationalStatus" = 'ACTIVE'
          AND (
            (
              j."providerType" = 'INDIVIDUAL'
              AND dp."isPlatformApproved" = true
              AND dp."workflowStatus" = 'APPROVED'
            )
            OR (
              j."providerType" = 'AGENCY'
              AND a."isActive" = true
              AND a."workflowStatus" = 'APPROVED'
              AND a."operationalStatus" = 'ACTIVE'
              AND ad."isActive" = true
              AND ad."approvalStatus" = 'VERIFIED'
              AND ad."canPublishJourneys" = true
            )
          )
          AND ST_DWithin(
            j."routeGeog",
            ST_SetSRID(ST_MakePoint(${query.pickupLongitude}, ${query.pickupLatitude}), 4326)::geography,
            ${query.maxPickupDetourMeters}::double precision
          )
          AND ST_DWithin(
            j."routeGeog",
            ST_SetSRID(ST_MakePoint(${query.destinationLongitude}, ${query.destinationLatitude}), 4326)::geography,
            ${query.maxDestinationDetourMeters}::double precision
          )
          AND ST_LineLocatePoint(
            j."routeGeog"::geometry,
            ST_SetSRID(ST_MakePoint(${query.pickupLongitude}, ${query.pickupLatitude}), 4326)
          ) < ST_LineLocatePoint(
            j."routeGeog"::geometry,
            ST_SetSRID(ST_MakePoint(${query.destinationLongitude}, ${query.destinationLatitude}), 4326)
          )
          ${vehicleCategoryFilter}
          ${maxFareFilter}
      )
      SELECT *
      FROM spatial_candidates
      WHERE "pickupCorridorDistanceMeters" <= LEAST(${query.maxPickupDetourMeters}::double precision, ("maxDetourMeters" + "pickupFlexibilityMeters")::double precision)
        AND "dropoffCorridorDistanceMeters" <= LEAST(${query.maxDestinationDetourMeters}::double precision, ("maxDetourMeters" + "dropoffFlexibilityMeters")::double precision)
      ORDER BY
        ("pickupCorridorDistanceMeters" + "dropoffCorridorDistanceMeters") ASC,
        "departureTime" ASC
      LIMIT ${candidateLimit}
    `,
      {
        timeoutMs: Math.min(databaseReliabilityConfig.transactionTimeoutMs, 10_000),
        statementTimeoutMs: spatialStatementTimeoutMs,
      },
    );

    return rows.map((row) => ({
      ...row,
      routeGeoJson:
        row.routeGeoJson && typeof row.routeGeoJson === 'object' && !Array.isArray(row.routeGeoJson)
          ? (row.routeGeoJson as unknown as GeoJsonLineString)
          : null,
      routeDistanceMeters: row.routeDistanceMeters ?? 0,
      routeDurationSeconds: row.routeDurationSeconds ?? 0,
      pickupCorridorDistanceMeters: row.pickupCorridorDistanceMeters,
      dropoffCorridorDistanceMeters: row.dropoffCorridorDistanceMeters,
    }));
  },

  async findPublicRouteById(journeyId: string): Promise<PublicJourneyRouteView | null> {
    const row = await prisma.journeyOffer.findUnique({
      where: { id: journeyId },
      select: {
        id: true,
        providerType: true,
        status: true,
        originLabel: true,
        destinationLabel: true,
        routeGeoJson: true,
        routeDistanceMeters: true,
        routeDurationSeconds: true,
        routingProviderName: true,
        departureTime: true,
        estimatedArrivalTime: true,
        availableSeats: true,
        publishedSeats: true,
        farePerSeatMinor: true,
        currency: true,
        vehicle: {
          select: {
            category: true,
            manufacturer: true,
            model: true,
          },
        },
      },
    });

    if (
      !row ||
      (row.status !== ('PUBLISHED' as JourneyStatus) && row.status !== ('FULL' as JourneyStatus))
    ) {
      return null;
    }

    return {
      journeyId: row.id,
      providerType: row.providerType,
      status: row.status,
      originLabel: row.originLabel,
      destinationLabel: row.destinationLabel,
      routeGeoJson:
        row.routeGeoJson && typeof row.routeGeoJson === 'object' && !Array.isArray(row.routeGeoJson)
          ? (row.routeGeoJson as unknown as GeoJsonLineString)
          : null,
      routeDistanceMeters: row.routeDistanceMeters,
      routeDurationSeconds: row.routeDurationSeconds,
      routingProviderName: row.routingProviderName,
      departureTime: row.departureTime,
      estimatedArrivalTime: row.estimatedArrivalTime,
      availableSeats: row.availableSeats,
      publishedSeats: row.publishedSeats,
      farePerSeatMinor: row.farePerSeatMinor,
      currency: row.currency,
      vehicle: row.vehicle,
    };
  },
};
