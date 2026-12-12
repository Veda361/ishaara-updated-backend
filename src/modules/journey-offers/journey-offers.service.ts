import { createMapsProvider } from '../../config/providers.js';
import { JourneyProviderType, JourneyStatus } from '../../generated/prisma/enums.js';
import { haversineDistanceMeters } from '../../providers/maps/geojson.js';
import {
  enqueueBookingNotificationJob,
  enqueueRefundProcessingJob,
} from '../../jobs/producers/phase4-jobs.js';
import type { MapsProvider } from '../../providers/maps/maps.provider.js';
import { bookingRealtimePublisher } from '../../realtime/publishers/booking-events.publisher.js';
import {
  journeyRealtimePublisher,
  type JourneyRealtimePublisher,
} from '../../realtime/publishers/journey-events.publisher.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/app-error.js';
import {
  journeySearchCache,
  type JourneySearchCache,
} from '../journey-discovery/journey-cache.service.js';
import { assertJourneyPublishingEligibility } from './journey-eligibility.js';
import {
  prismaJourneyOffersRepository,
  type JourneyOffersRepository,
} from './journey-offers.repository.js';
import type {
  CreateJourneyInput,
  ListAgencyJourneysQuery,
  ListMyJourneysQuery,
  UpdateJourneyInput,
} from './journey-offers.schema.js';
import type { JourneyOfferView } from './journey-offers.types.js';
import { assertJourneyTransition } from './journey-state-machine.js';

const MIN_JOURNEY_DISTANCE_METERS = 200;

export class JourneyOffersService {
  constructor(
    private readonly repo: JourneyOffersRepository = prismaJourneyOffersRepository,
    private readonly getMapsProvider: () => MapsProvider = createMapsProvider,
    private readonly cache: JourneySearchCache = journeySearchCache,
    private readonly realtime: JourneyRealtimePublisher = journeyRealtimePublisher,
  ) {}

  private assertValidCoordinatesAndTime(params: {
    originLatitude: number;
    originLongitude: number;
    destinationLatitude: number;
    destinationLongitude: number;
    departureTime: Date;
  }): void {
    const distance = haversineDistanceMeters(
      { latitude: params.originLatitude, longitude: params.originLongitude },
      { latitude: params.destinationLatitude, longitude: params.destinationLongitude },
    );
    if (distance < MIN_JOURNEY_DISTANCE_METERS) {
      throw new BadRequestError(
        'Origin and destination must be at least 200 meters apart',
        [],
        'INVALID_ROUTE_SPAN',
      );
    }

    if (params.departureTime.getTime() <= Date.now()) {
      throw new BadRequestError(
        'Departure time must be in the future',
        [],
        'INVALID_DEPARTURE_TIME',
      );
    }
  }

  async createDraftJourney(params: {
    actorUserId: string;
    input: CreateJourneyInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<JourneyOfferView> {
    const departureTime = new Date(params.input.departureTime);
    this.assertValidCoordinatesAndTime({
      originLatitude: params.input.origin.latitude,
      originLongitude: params.input.origin.longitude,
      destinationLatitude: params.input.destination.latitude,
      destinationLongitude: params.input.destination.longitude,
      departureTime,
    });

    const ctx = await this.repo.loadPublishingContext({
      userId: params.actorUserId,
      vehicleId: params.input.vehicleId,
      ...(params.input.agencyId ? { agencyId: params.input.agencyId } : {}),
    });

    assertJourneyPublishingEligibility(ctx, params.input.publishedSeats);

    const providerType = ctx.agencyContext
      ? JourneyProviderType.AGENCY
      : JourneyProviderType.INDIVIDUAL;

    const mapsProvider = this.getMapsProvider();
    const route = await mapsProvider.calculateRoute(
      { latitude: params.input.origin.latitude, longitude: params.input.origin.longitude },
      {
        latitude: params.input.destination.latitude,
        longitude: params.input.destination.longitude,
      },
    );
    const estimatedArrivalTime = new Date(departureTime.getTime() + route.durationSeconds * 1000);

    return this.repo.createDraft({
      actorUserId: params.actorUserId,
      driverProfileId: ctx.driverProfile.id,
      agencyId: ctx.agencyContext?.agencyId ?? null,
      providerType,
      totalVehicleCapacity: ctx.vehicle.seatingCapacity,
      input: params.input,
      route,
      estimatedArrivalTime,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });
  }

  async publishJourney(params: {
    actorUserId: string;
    journeyId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<JourneyOfferView> {
    const existing = await this.repo.findById(params.journeyId);
    if (!existing) {
      throw new NotFoundError('Journey not found', 'JOURNEY_NOT_FOUND');
    }

    if (existing.driverUserId !== params.actorUserId) {
      throw new ForbiddenError('You are not authorized to publish this journey');
    }

    assertJourneyTransition(existing.status, JourneyStatus.PUBLISHED);

    if (existing.departureTime.getTime() <= Date.now()) {
      throw new BadRequestError(
        'Cannot publish a journey whose departure time is in the past',
        [],
        'INVALID_DEPARTURE_TIME',
      );
    }

    const ctx = await this.repo.loadPublishingContext({
      userId: params.actorUserId,
      vehicleId: existing.vehicleId,
      ...(existing.agencyId ? { agencyId: existing.agencyId } : {}),
    });

    assertJourneyPublishingEligibility(ctx, existing.publishedSeats);

    const mapsProvider = this.getMapsProvider();
    const route = await mapsProvider.calculateRoute(
      { latitude: existing.originLatitude, longitude: existing.originLongitude },
      { latitude: existing.destinationLatitude, longitude: existing.destinationLongitude },
    );
    const estimatedArrivalTime = new Date(
      existing.departureTime.getTime() + route.durationSeconds * 1000,
    );

    const published = await this.repo.publishJourney({
      journeyId: existing.id,
      actorUserId: params.actorUserId,
      agencyId: existing.agencyId,
      route,
      estimatedArrivalTime,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });

    await this.cache.invalidateSearchCache();

    this.realtime.emitJourneyPublished({
      journeyId: published.id,
      driverId: published.driverProfileId,
      providerType: published.providerType,
      departureTime: published.departureTime.toISOString(),
      availableSeats: published.availableSeats,
      agencyId: published.agencyId,
      ...(params.requestId ? { correlationId: params.requestId } : {}),
    });

    return published;
  }

  async listMyJourneys(params: {
    actorUserId: string;
    query: ListMyJourneysQuery;
  }): Promise<{ items: JourneyOfferView[]; total: number }> {
    const driverProfileId = await this.repo.findDriverProfileIdByUserId(params.actorUserId);
    if (!driverProfileId) {
      throw new ForbiddenError('Driver profile required', 'DRIVER_PROFILE_REQUIRED');
    }

    return this.repo.listByDriverProfile({
      driverProfileId,
      page: params.query.page,
      limit: params.query.limit,
      ...(params.query.status ? { status: params.query.status } : {}),
    });
  }

  async listAgencyJourneys(params: {
    agencyId: string;
    query: ListAgencyJourneysQuery;
  }): Promise<{ items: JourneyOfferView[]; total: number }> {
    const listAgencyRepo = this.repo.listByAgency ?? prismaJourneyOffersRepository.listByAgency;
    if (!listAgencyRepo) {
      return { items: [], total: 0 };
    }
    return listAgencyRepo({
      agencyId: params.agencyId,
      page: params.query.page,
      limit: params.query.limit,
      ...(params.query.status ? { status: params.query.status } : {}),
      ...(params.query.driverProfileId ? { driverProfileId: params.query.driverProfileId } : {}),
    });
  }

  async getMyJourneyById(params: {
    actorUserId: string;
    journeyId: string;
  }): Promise<JourneyOfferView> {
    const found = await this.repo.findById(params.journeyId);
    if (!found) {
      throw new NotFoundError('Journey not found', 'JOURNEY_NOT_FOUND');
    }

    if (found.driverUserId !== params.actorUserId) {
      throw new ForbiddenError('You do not have access to this journey');
    }

    const { driverUserId: _omit, ...view } = found;
    return view;
  }

  async updateJourney(params: {
    actorUserId: string;
    journeyId: string;
    input: UpdateJourneyInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<JourneyOfferView> {
    const existing = await this.repo.findById(params.journeyId);
    if (!existing) {
      throw new NotFoundError('Journey not found', 'JOURNEY_NOT_FOUND');
    }

    if (existing.driverUserId !== params.actorUserId) {
      throw new ForbiddenError('You are not authorized to modify this journey');
    }

    if (
      existing.status !== JourneyStatus.DRAFT &&
      existing.status !== JourneyStatus.PUBLISHED &&
      existing.status !== JourneyStatus.FULL
    ) {
      throw new ConflictError(
        `Journey cannot be modified in status ${existing.status}`,
        'JOURNEY_NOT_EDITABLE',
      );
    }

    if (
      existing.status !== JourneyStatus.DRAFT &&
      (params.input.origin !== undefined ||
        params.input.destination !== undefined ||
        params.input.departureTime !== undefined)
    ) {
      throw new ConflictError(
        'Origin, destination, and departureTime cannot be modified after a journey is published',
        'CRITICAL_FIELDS_LOCKED_AFTER_PUBLISH',
      );
    }

    let nextAvailableSeats: number | undefined;
    if (params.input.publishedSeats !== undefined) {
      if (params.input.publishedSeats > existing.totalVehicleCapacity) {
        throw new BadRequestError('publishedSeats cannot exceed vehicle seating capacity');
      }
      if (params.input.publishedSeats < existing.reservedSeats) {
        throw new ConflictError(
          'publishedSeats cannot be reduced below currently reserved seats',
          'SEATS_ALREADY_RESERVED',
        );
      }
      nextAvailableSeats = params.input.publishedSeats - existing.reservedSeats;
    }

    const nextOriginLat = params.input.origin?.latitude ?? existing.originLatitude;
    const nextOriginLng = params.input.origin?.longitude ?? existing.originLongitude;
    const nextDestLat = params.input.destination?.latitude ?? existing.destinationLatitude;
    const nextDestLng = params.input.destination?.longitude ?? existing.destinationLongitude;
    const nextDeparture = params.input.departureTime
      ? new Date(params.input.departureTime)
      : existing.departureTime;

    let updatedRoute;
    let updatedArrival: Date | undefined;
    if (params.input.origin || params.input.destination || params.input.departureTime) {
      this.assertValidCoordinatesAndTime({
        originLatitude: nextOriginLat,
        originLongitude: nextOriginLng,
        destinationLatitude: nextDestLat,
        destinationLongitude: nextDestLng,
        departureTime: nextDeparture,
      });

      const route = await this.getMapsProvider().calculateRoute(
        { latitude: nextOriginLat, longitude: nextOriginLng },
        { latitude: nextDestLat, longitude: nextDestLng },
      );
      updatedRoute = route;
      updatedArrival = new Date(nextDeparture.getTime() + route.durationSeconds * 1000);
    }

    const updated = await this.repo.updateJourney({
      journeyId: existing.id,
      actorUserId: params.actorUserId,
      agencyId: existing.agencyId,
      data: {
        ...(params.input.origin
          ? {
              originLabel: params.input.origin.label,
              originLatitude: params.input.origin.latitude,
              originLongitude: params.input.origin.longitude,
            }
          : {}),
        ...(params.input.destination
          ? {
              destinationLabel: params.input.destination.label,
              destinationLatitude: params.input.destination.latitude,
              destinationLongitude: params.input.destination.longitude,
            }
          : {}),
        ...(params.input.departureTime ? { departureTime: nextDeparture } : {}),
        ...(updatedArrival ? { estimatedArrivalTime: updatedArrival } : {}),
        ...(params.input.publishedSeats !== undefined
          ? { publishedSeats: params.input.publishedSeats }
          : {}),
        ...(nextAvailableSeats !== undefined ? { availableSeats: nextAvailableSeats } : {}),
        ...(existing.status === JourneyStatus.FULL &&
        nextAvailableSeats !== undefined &&
        nextAvailableSeats > 0 &&
        nextDeparture.getTime() > Date.now()
          ? { status: JourneyStatus.PUBLISHED }
          : {}),
        ...(params.input.farePerSeatMinor !== undefined
          ? { farePerSeatMinor: params.input.farePerSeatMinor }
          : {}),
        ...(params.input.maxDetourMeters !== undefined
          ? { maxDetourMeters: params.input.maxDetourMeters }
          : {}),
        ...(params.input.maxDetourSeconds !== undefined
          ? { maxDetourSeconds: params.input.maxDetourSeconds }
          : {}),
        ...(params.input.pickupFlexibilityMeters !== undefined
          ? { pickupFlexibilityMeters: params.input.pickupFlexibilityMeters }
          : {}),
        ...(params.input.dropoffFlexibilityMeters !== undefined
          ? { dropoffFlexibilityMeters: params.input.dropoffFlexibilityMeters }
          : {}),
        ...(updatedRoute ? { route: updatedRoute } : {}),
      },
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });

    if (updated.status === JourneyStatus.PUBLISHED || updated.status === JourneyStatus.FULL) {
      await this.cache.invalidateSearchCache();
      this.realtime.emitJourneyUpdated({
        journeyId: updated.id,
        driverId: updated.driverProfileId,
        availableSeats: updated.availableSeats,
        status: updated.status,
        departureTime: updated.departureTime.toISOString(),
        agencyId: updated.agencyId,
        ...(params.requestId ? { correlationId: params.requestId } : {}),
      });
    }

    return updated;
  }

  async cancelJourney(params: {
    actorUserId: string;
    journeyId: string;
    reason?: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<JourneyOfferView> {
    const existing = await this.repo.findById(params.journeyId);
    if (!existing) {
      throw new NotFoundError('Journey not found', 'JOURNEY_NOT_FOUND');
    }

    if (existing.driverUserId !== params.actorUserId) {
      throw new ForbiddenError('You are not authorized to cancel this journey');
    }

    assertJourneyTransition(existing.status, JourneyStatus.CANCELLED);

    const cancelled = await this.repo.cancelJourney({
      journeyId: existing.id,
      actorUserId: params.actorUserId,
      agencyId: existing.agencyId,
      ...(params.reason ? { reason: params.reason } : {}),
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });

    await this.cache.invalidateSearchCache();

    const { cascadedBookings, cascadedRefunds, ...journeyView } = cancelled;

    if (cascadedRefunds && cascadedRefunds.length > 0) {
      await Promise.all(
        cascadedRefunds.map((refund) =>
          enqueueRefundProcessingJob({
            refundId: refund.refundId,
            bookingId: refund.bookingId,
            paymentTransactionId: refund.paymentTransactionId,
          }),
        ),
      );
    }

    if (cascadedBookings && cascadedBookings.length > 0) {
      for (const b of cascadedBookings) {
        bookingRealtimePublisher.emitBookingCancelled({
          bookingId: b.bookingId,
          journeyId: journeyView.id,
          passengerId: b.passengerUserId,
          driverId: journeyView.driverProfileId,
          agencyId: journeyView.agencyId,
          cancelledBy: journeyView.agencyId ? 'AGENCY' : 'DRIVER',
          ...(params.reason ? { reason: params.reason } : {}),
          ...(params.requestId ? { correlationId: params.requestId } : {}),
        });
      }

      await Promise.all(
        cascadedBookings.map((b) =>
          enqueueBookingNotificationJob({
            bookingId: b.bookingId,
            eventType: 'BOOKING_CANCELLED',
            recipientUserId: b.passengerUserId,
            idempotencyKey: `journey-cancel-notify:${b.bookingId}`,
          }),
        ),
      );
    }

    this.realtime.emitJourneyCancelled({
      journeyId: journeyView.id,
      driverId: journeyView.driverProfileId,
      cancelledAt: (journeyView.cancelledAt ?? new Date()).toISOString(),
      agencyId: journeyView.agencyId,
      ...(params.requestId ? { correlationId: params.requestId } : {}),
    });

    return journeyView;
  }
}

export const journeyOffersService = new JourneyOffersService();
