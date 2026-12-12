import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  BookingStatus,
  CancelledByRole,
  type JourneyProviderType,
  JourneyStatus,
  PaymentStatus,
  RefundStatus,
  SeatReservationStatus,
} from '../../generated/prisma/enums.js';
import type { GeoJsonLineString } from '../../providers/maps/geojson.js';
import type { RouteCalculationResult } from '../../providers/maps/maps.provider.js';
import { ForbiddenError } from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import type { CreateJourneyInput } from './journey-offers.schema.js';
import type { JourneyOfferView, JourneyPublishingContext } from './journey-offers.types.js';

export interface JourneyOffersRepository {
  loadPublishingContext(params: {
    userId: string;
    vehicleId: string;
    agencyId?: string;
  }): Promise<JourneyPublishingContext>;
  findDriverProfileIdByUserId(userId: string): Promise<string | null>;
  findById(journeyId: string): Promise<(JourneyOfferView & { driverUserId: string }) | null>;
  listByDriverProfile(params: {
    driverProfileId: string;
    page: number;
    limit: number;
    status?: JourneyStatus;
  }): Promise<{ items: JourneyOfferView[]; total: number }>;
  listByAgency?: (params: {
    agencyId: string;
    page: number;
    limit: number;
    status?: JourneyStatus;
    driverProfileId?: string;
  }) => Promise<{ items: JourneyOfferView[]; total: number }>;
  createDraft(params: {
    actorUserId: string;
    driverProfileId: string;
    agencyId: string | null;
    providerType: JourneyProviderType;
    totalVehicleCapacity: number;
    input: CreateJourneyInput;
    route?: RouteCalculationResult;
    estimatedArrivalTime?: Date;
    requestId?: string;
    ipAddress?: string;
  }): Promise<JourneyOfferView>;
  updateJourney(params: {
    journeyId: string;
    actorUserId: string;
    agencyId: string | null;
    data: {
      originLabel?: string;
      originLatitude?: number;
      originLongitude?: number;
      destinationLabel?: string;
      destinationLatitude?: number;
      destinationLongitude?: number;
      departureTime?: Date;
      estimatedArrivalTime?: Date | null;
      publishedSeats?: number;
      availableSeats?: number;
      status?: JourneyStatus;
      farePerSeatMinor?: number;
      maxDetourMeters?: number;
      maxDetourSeconds?: number;
      pickupFlexibilityMeters?: number;
      dropoffFlexibilityMeters?: number;
      route?: RouteCalculationResult;
    };
    requestId?: string;
    ipAddress?: string;
  }): Promise<JourneyOfferView>;
  publishJourney(params: {
    journeyId: string;
    actorUserId: string;
    agencyId: string | null;
    route: RouteCalculationResult;
    estimatedArrivalTime: Date;
    requestId?: string;
    ipAddress?: string;
  }): Promise<JourneyOfferView>;
  cancelJourney(params: {
    journeyId: string;
    actorUserId: string;
    agencyId: string | null;
    reason?: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<
    JourneyOfferView & {
      cascadedBookings?: Array<{ bookingId: string; passengerUserId: string }>;
      cascadedRefunds?: Array<{
        refundId: string;
        bookingId: string;
        paymentTransactionId: string;
      }>;
    }
  >;
}

function mapJourneyOffer(row: {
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
  routeGeoJson: Prisma.JsonValue | null;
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
}): JourneyOfferView {
  return {
    ...row,
    routeGeoJson:
      row.routeGeoJson && typeof row.routeGeoJson === 'object' && !Array.isArray(row.routeGeoJson)
        ? (row.routeGeoJson as unknown as GeoJsonLineString)
        : null,
  };
}

async function syncPostgisGeometry(
  tx: Prisma.TransactionClient,
  params: {
    journeyId: string;
    originLongitude: number;
    originLatitude: number;
    destinationLongitude: number;
    destinationLatitude: number;
    routeGeoJson?: GeoJsonLineString;
  },
): Promise<void> {
  if (params.routeGeoJson) {
    const geoJsonString = JSON.stringify(params.routeGeoJson);
    await tx.$executeRaw`
      UPDATE "journey_offers"
      SET
        "originGeog" = ST_SetSRID(ST_MakePoint(${params.originLongitude}, ${params.originLatitude}), 4326)::geography,
        "destinationGeog" = ST_SetSRID(ST_MakePoint(${params.destinationLongitude}, ${params.destinationLatitude}), 4326)::geography,
        "routeGeog" = ST_SetSRID(ST_GeomFromGeoJSON(${geoJsonString}), 4326)::geography
      WHERE "id" = ${params.journeyId}::uuid
    `;
    return;
  }

  await tx.$executeRaw`
    UPDATE "journey_offers"
    SET
      "originGeog" = ST_SetSRID(ST_MakePoint(${params.originLongitude}, ${params.originLatitude}), 4326)::geography,
      "destinationGeog" = ST_SetSRID(ST_MakePoint(${params.destinationLongitude}, ${params.destinationLatitude}), 4326)::geography
    WHERE "id" = ${params.journeyId}::uuid
  `;
}

export const prismaJourneyOffersRepository: JourneyOffersRepository = {
  async loadPublishingContext({ userId, vehicleId, agencyId }): Promise<JourneyPublishingContext> {
    const driver = await prisma.driverProfile.findUnique({
      where: { userId },
      select: {
        id: true,
        isPlatformApproved: true,
        workflowStatus: true,
      },
    });

    if (!driver) {
      throw new ForbiddenError(
        'Driver profile is required to manage journeys',
        'DRIVER_PROFILE_REQUIRED',
      );
    }

    const vehicle = await prisma.vehicle.findUnique({
      where: { id: vehicleId },
      select: {
        id: true,
        agencyId: true,
        ownerDriverProfileId: true,
        seatingCapacity: true,
        verificationStatus: true,
        operationalStatus: true,
        isActive: true,
      },
    });

    if (!vehicle) {
      throw new ForbiddenError('Vehicle not found or inaccessible', 'VEHICLE_NOT_FOUND');
    }

    if (!agencyId) {
      return {
        userId,
        driverProfile: driver,
        vehicle,
        agencyContext: null,
      };
    }

    const [membership, agency, agencyDriver, assignment] = await Promise.all([
      prisma.agencyMembership.findUnique({
        where: { agencyId_userId: { agencyId, userId } },
        select: { isActive: true, status: true },
      }),
      prisma.agency.findUnique({
        where: { id: agencyId },
        select: { isActive: true, workflowStatus: true, operationalStatus: true },
      }),
      prisma.agencyDriver.findUnique({
        where: { agencyId_driverProfileId: { agencyId, driverProfileId: driver.id } },
        select: { isActive: true, approvalStatus: true, canPublishJourneys: true },
      }),
      prisma.vehicleAssignment.findFirst({
        where: { vehicleId, driverProfileId: driver.id, agencyId, isActive: true },
        select: { id: true },
      }),
    ]);

    return {
      userId,
      driverProfile: driver,
      vehicle,
      agencyContext: {
        agencyId,
        agencyIsActive: agency?.isActive ?? false,
        agencyWorkflowStatus: agency?.workflowStatus ?? 'NOT_SUBMITTED',
        agencyOperationalStatus: agency?.operationalStatus ?? 'INACTIVE',
        membershipIsActive: membership?.isActive ?? false,
        membershipStatus: membership?.status ?? 'REVOKED',
        agencyDriverIsActive: agencyDriver?.isActive ?? false,
        agencyDriverApprovalStatus: agencyDriver?.approvalStatus ?? 'PENDING',
        canPublishJourneys: agencyDriver?.canPublishJourneys ?? false,
        hasActiveVehicleAssignment: assignment !== null,
      },
    };
  },

  async findDriverProfileIdByUserId(userId: string): Promise<string | null> {
    const driver = await prisma.driverProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    return driver?.id ?? null;
  },

  async findById(journeyId: string) {
    const row = await prisma.journeyOffer.findUnique({
      where: { id: journeyId },
      include: {
        driverProfile: { select: { userId: true } },
      },
    });

    if (!row) {
      return null;
    }

    const { driverProfile, ...rest } = row;
    return {
      ...mapJourneyOffer(rest),
      driverUserId: driverProfile.userId,
    };
  },

  async listByDriverProfile({ driverProfileId, page, limit, status }) {
    const where = {
      driverProfileId,
      ...(status ? { status } : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.journeyOffer.findMany({
        where,
        orderBy: { departureTime: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.journeyOffer.count({ where }),
    ]);

    return {
      items: rows.map(mapJourneyOffer),
      total,
    };
  },

  async listByAgency({ agencyId, page, limit, status, driverProfileId }) {
    const where = {
      agencyId,
      ...(status ? { status } : {}),
      ...(driverProfileId ? { driverProfileId } : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.journeyOffer.findMany({
        where,
        orderBy: { departureTime: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.journeyOffer.count({ where }),
    ]);

    return {
      items: rows.map(mapJourneyOffer),
      total,
    };
  },

  async createDraft(params): Promise<JourneyOfferView> {
    const {
      actorUserId,
      driverProfileId,
      agencyId,
      providerType,
      totalVehicleCapacity,
      input,
      route,
      estimatedArrivalTime,
    } = params;

    return prisma.$transaction(async (tx) => {
      const created = await tx.journeyOffer.create({
        data: {
          driverProfileId,
          agencyId,
          vehicleId: input.vehicleId,
          providerType,
          originLabel: input.origin.label,
          originLatitude: input.origin.latitude,
          originLongitude: input.origin.longitude,
          destinationLabel: input.destination.label,
          destinationLatitude: input.destination.latitude,
          destinationLongitude: input.destination.longitude,
          ...(route
            ? {
                routeGeoJson: route.geometry as unknown as Prisma.InputJsonValue,
                routePolyline: route.encodedPolyline ?? null,
                routeDistanceMeters: route.distanceMeters,
                routeDurationSeconds: route.durationSeconds,
                routingProviderName: route.providerName,
              }
            : {}),
          departureTime: new Date(input.departureTime),
          estimatedArrivalTime: estimatedArrivalTime ?? null,
          totalVehicleCapacity,
          publishedSeats: input.publishedSeats,
          reservedSeats: 0,
          availableSeats: input.publishedSeats,
          farePerSeatMinor: input.farePerSeatMinor,
          currency: input.currency,
          maxDetourMeters: input.maxDetourMeters,
          maxDetourSeconds: input.maxDetourSeconds,
          pickupFlexibilityMeters: input.pickupFlexibilityMeters,
          dropoffFlexibilityMeters: input.dropoffFlexibilityMeters,
          status: JourneyStatus.DRAFT,
        },
      });

      await syncPostgisGeometry(tx, {
        journeyId: created.id,
        originLongitude: created.originLongitude,
        originLatitude: created.originLatitude,
        destinationLongitude: created.destinationLongitude,
        destinationLatitude: created.destinationLatitude,
        ...(route ? { routeGeoJson: route.geometry } : {}),
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'JOURNEY_DRAFT_CREATED',
          entityType: 'JourneyOffer',
          entityId: created.id,
          metadata: { providerType, vehicleId: input.vehicleId },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return mapJourneyOffer(created);
    });
  },

  async updateJourney(params): Promise<JourneyOfferView> {
    const { journeyId, actorUserId, agencyId, data } = params;
    return prisma.$transaction(async (tx) => {
      const updated = await tx.journeyOffer.update({
        where: { id: journeyId },
        data: {
          ...(data.originLabel !== undefined ? { originLabel: data.originLabel } : {}),
          ...(data.originLatitude !== undefined ? { originLatitude: data.originLatitude } : {}),
          ...(data.originLongitude !== undefined ? { originLongitude: data.originLongitude } : {}),
          ...(data.destinationLabel !== undefined
            ? { destinationLabel: data.destinationLabel }
            : {}),
          ...(data.destinationLatitude !== undefined
            ? { destinationLatitude: data.destinationLatitude }
            : {}),
          ...(data.destinationLongitude !== undefined
            ? { destinationLongitude: data.destinationLongitude }
            : {}),
          ...(data.departureTime !== undefined ? { departureTime: data.departureTime } : {}),
          ...(data.estimatedArrivalTime !== undefined
            ? { estimatedArrivalTime: data.estimatedArrivalTime }
            : {}),
          ...(data.publishedSeats !== undefined ? { publishedSeats: data.publishedSeats } : {}),
          ...(data.availableSeats !== undefined ? { availableSeats: data.availableSeats } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.farePerSeatMinor !== undefined
            ? { farePerSeatMinor: data.farePerSeatMinor }
            : {}),
          ...(data.maxDetourMeters !== undefined ? { maxDetourMeters: data.maxDetourMeters } : {}),
          ...(data.maxDetourSeconds !== undefined
            ? { maxDetourSeconds: data.maxDetourSeconds }
            : {}),
          ...(data.pickupFlexibilityMeters !== undefined
            ? { pickupFlexibilityMeters: data.pickupFlexibilityMeters }
            : {}),
          ...(data.dropoffFlexibilityMeters !== undefined
            ? { dropoffFlexibilityMeters: data.dropoffFlexibilityMeters }
            : {}),
          ...(data.route
            ? {
                routeGeoJson: data.route.geometry as unknown as Prisma.InputJsonValue,
                routePolyline: data.route.encodedPolyline ?? null,
                routeDistanceMeters: data.route.distanceMeters,
                routeDurationSeconds: data.route.durationSeconds,
                routingProviderName: data.route.providerName,
              }
            : {}),
        },
      });

      if (
        data.originLatitude !== undefined ||
        data.destinationLatitude !== undefined ||
        data.route !== undefined
      ) {
        await syncPostgisGeometry(tx, {
          journeyId: updated.id,
          originLongitude: updated.originLongitude,
          originLatitude: updated.originLatitude,
          destinationLongitude: updated.destinationLongitude,
          destinationLatitude: updated.destinationLatitude,
          ...(data.route ? { routeGeoJson: data.route.geometry } : {}),
        });
      }

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'JOURNEY_UPDATED',
          entityType: 'JourneyOffer',
          entityId: updated.id,
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return mapJourneyOffer(updated);
    });
  },

  async publishJourney(params): Promise<JourneyOfferView> {
    const { journeyId, actorUserId, agencyId, route, estimatedArrivalTime } = params;
    return prisma.$transaction(async (tx) => {
      const now = new Date();
      const updated = await tx.journeyOffer.update({
        where: { id: journeyId },
        data: {
          status: JourneyStatus.PUBLISHED,
          publishedAt: now,
          routeGeoJson: route.geometry as unknown as Prisma.InputJsonValue,
          routePolyline: route.encodedPolyline ?? null,
          routeDistanceMeters: route.distanceMeters,
          routeDurationSeconds: route.durationSeconds,
          routingProviderName: route.providerName,
          estimatedArrivalTime,
        },
      });

      await syncPostgisGeometry(tx, {
        journeyId: updated.id,
        originLongitude: updated.originLongitude,
        originLatitude: updated.originLatitude,
        destinationLongitude: updated.destinationLongitude,
        destinationLatitude: updated.destinationLatitude,
        routeGeoJson: route.geometry,
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'JOURNEY_PUBLISHED',
          entityType: 'JourneyOffer',
          entityId: updated.id,
          metadata: {
            providerType: updated.providerType,
            routingProviderName: route.providerName,
            routeDistanceMeters: route.distanceMeters,
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return mapJourneyOffer(updated);
    });
  },

  async cancelJourney(params) {
    const { journeyId, actorUserId, agencyId, reason } = params;
    return prisma.$transaction(async (tx) => {
      const now = new Date();
      const lockedRows = await tx.$queryRaw<Array<{ id: string; publishedSeats: number }>>`
        SELECT "id", "publishedSeats" FROM "journey_offers" WHERE "id" = ${journeyId}::uuid FOR UPDATE
      `;
      const lockedPublishedSeats = lockedRows[0]?.publishedSeats ?? 0;

      const activeBookings = await tx.booking.findMany({
        where: {
          journeyId,
          status: {
            in: [BookingStatus.PENDING, BookingStatus.ACCEPTED, BookingStatus.CONFIRMED],
          },
        },
        include: {
          payments: {
            where: { status: PaymentStatus.CAPTURED },
            orderBy: { capturedAt: 'desc' },
            take: 1,
          },
          refunds: {
            where: {
              status: {
                in: [RefundStatus.REQUESTED, RefundStatus.PROCESSING, RefundStatus.SUCCEEDED],
              },
            },
            select: { id: true },
          },
        },
      });

      const cancelledByRole = agencyId ? CancelledByRole.AGENCY : CancelledByRole.DRIVER;
      const cancelReason = reason ?? 'Journey cancelled by provider';
      const cascadedBookings: Array<{ bookingId: string; passengerUserId: string }> = [];
      const cascadedRefunds: Array<{
        refundId: string;
        bookingId: string;
        paymentTransactionId: string;
      }> = [];

      for (const booking of activeBookings) {
        await tx.booking.update({
          where: { id: booking.id },
          data: {
            status: BookingStatus.CANCELLED,
            cancelledAt: now,
            cancelledByRole,
            cancelledByUserId: actorUserId,
            cancellationReason: cancelReason,
          },
        });

        await tx.seatReservation.updateMany({
          where: {
            bookingId: booking.id,
            status: { in: [SeatReservationStatus.HELD, SeatReservationStatus.CONFIRMED] },
          },
          data: {
            status: SeatReservationStatus.RELEASED,
            releasedAt: now,
            releaseReason: `JOURNEY_CANCELLED: ${cancelReason}`,
          },
        });

        await tx.bookingStatusHistory.create({
          data: {
            bookingId: booking.id,
            fromStatus: booking.status,
            toStatus: BookingStatus.CANCELLED,
            actorUserId,
            reason: `Parent journey cancelled: ${cancelReason}`,
          },
        });

        const capturedPayment = booking.payments[0];
        if (capturedPayment && booking.refunds.length === 0) {
          const refund = await tx.refundTransaction.create({
            data: {
              bookingId: booking.id,
              paymentTransactionId: capturedPayment.id,
              requestedByUserId: actorUserId,
              amountMinorUnits: capturedPayment.amountMinorUnits,
              currency: capturedPayment.currency,
              status: RefundStatus.REQUESTED,
              reason: `PROVIDER_OR_SYSTEM_CANCELLATION_FULL_REFUND: ${cancelReason}`,
              idempotencyKey: `journey-cancel-refund:${booking.id}`,
            },
            select: { id: true },
          });
          cascadedRefunds.push({
            refundId: refund.id,
            bookingId: booking.id,
            paymentTransactionId: capturedPayment.id,
          });
        }

        await recordAuditLog(
          {
            actorId: actorUserId,
            agencyId,
            action: 'booking.cancelled',
            entityType: 'Booking',
            entityId: booking.id,
            metadata: {
              reason: cancelReason,
              cascadeFromJourneyId: journeyId,
            },
            requestId: params.requestId ?? null,
            ipAddress: params.ipAddress ?? null,
          },
          tx,
        );

        cascadedBookings.push({
          bookingId: booking.id,
          passengerUserId: booking.passengerUserId,
        });
      }

      const updated = await tx.journeyOffer.update({
        where: { id: journeyId },
        data: {
          status: JourneyStatus.CANCELLED,
          cancelledAt: now,
          cancellationReason: reason ?? null,
          reservedSeats: 0,
          ...(lockedPublishedSeats > 0 ? { availableSeats: lockedPublishedSeats } : {}),
        },
      });

      await recordAuditLog(
        {
          actorId: actorUserId,
          agencyId,
          action: 'JOURNEY_CANCELLED',
          entityType: 'JourneyOffer',
          entityId: updated.id,
          metadata: {
            ...(reason ? { reason } : {}),
            cascadedBookingsCount: cascadedBookings.length,
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return {
        ...mapJourneyOffer(updated),
        cascadedBookings,
        cascadedRefunds,
      };
    });
  },
};
