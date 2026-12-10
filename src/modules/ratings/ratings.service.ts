import { prisma } from '../../config/database.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  AgencyRole,
  BookingStatus,
  RatingDirection,
  RatingModerationStatus,
} from '../../generated/prisma/enums.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import { sanitizeMessageContent } from '../messaging/messaging.service.js';
import type { CreateRatingBody, ListRatingsQuery, ReportRatingBody } from './ratings.schema.js';

export function resolveRatingDirectionAndRatee(params: {
  actorUserId: string;
  passengerUserId: string;
  driverUserId: string;
}): { direction: RatingDirection; rateeUserId: string } {
  if (params.actorUserId === params.passengerUserId) {
    if (params.driverUserId === params.passengerUserId) {
      throw new ConflictError('Cannot submit a self-rating', 'SELF_RATING_NOT_ALLOWED');
    }
    return {
      direction: RatingDirection.PASSENGER_TO_DRIVER,
      rateeUserId: params.driverUserId,
    };
  }

  if (params.actorUserId === params.driverUserId) {
    return {
      direction: RatingDirection.DRIVER_TO_PASSENGER,
      rateeUserId: params.passengerUserId,
    };
  }

  throw new ForbiddenError('You are not a participant of this booking', 'RATING_ACCESS_DENIED');
}

export class RatingsService {
  async createRating(params: {
    actorUserId: string;
    input: CreateRatingBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const booking = await prisma.booking.findUnique({
      where: { id: params.input.bookingId },
      include: {
        journey: {
          select: {
            id: true,
            agencyId: true,
            driverProfile: { select: { userId: true } },
          },
        },
      },
    });

    if (!booking) {
      throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
    }

    const { direction, rateeUserId } = resolveRatingDirectionAndRatee({
      actorUserId: params.actorUserId,
      passengerUserId: booking.passengerUserId,
      driverUserId: booking.journey.driverProfile.userId,
    });

    if (booking.status !== BookingStatus.COMPLETED) {
      throw new ConflictError(
        `Bookings can only be rated after completion (current: ${booking.status})`,
        'BOOKING_NOT_COMPLETED',
      );
    }

    const sanitizedReview = params.input.reviewText
      ? sanitizeMessageContent(params.input.reviewText)
      : null;

    try {
      return await prisma.$transaction(async (tx) => {
        const rating = await tx.rating.create({
          data: {
            bookingId: booking.id,
            journeyId: booking.journey.id,
            raterUserId: params.actorUserId,
            rateeUserId,
            direction,
            score: params.input.score,
            reviewText: sanitizedReview,
            moderationStatus: RatingModerationStatus.PUBLISHED,
          },
        });

        await recordAuditLog(
          {
            actorId: params.actorUserId,
            agencyId: booking.agencyId,
            action: 'rating.submitted',
            entityType: 'Rating',
            entityId: rating.id,
            metadata: {
              bookingId: booking.id,
              direction,
              score: rating.score,
            },
            requestId: params.requestId ?? null,
            ipAddress: params.ipAddress ?? null,
          },
          tx,
        );

        return rating;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictError(
          'You have already submitted a rating for this booking',
          'DUPLICATE_RATING',
        );
      }
      throw error;
    }
  }

  async getUserRatingsSummary(rateeUserId: string, query: ListRatingsQuery) {
    const userExists = await prisma.user.findUnique({
      where: { id: rateeUserId },
      select: { id: true, name: true },
    });

    if (!userExists) {
      throw new NotFoundError('User not found', 'USER_NOT_FOUND');
    }

    const where = {
      rateeUserId,
      moderationStatus: RatingModerationStatus.PUBLISHED,
    };

    const [aggregate, groups, reviews, total] = await Promise.all([
      prisma.rating.aggregate({
        where,
        _avg: { score: true },
        _count: { score: true },
      }),
      prisma.rating.groupBy({
        by: ['score'],
        where,
        _count: { score: true },
      }),
      prisma.rating.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          direction: true,
          score: true,
          reviewText: true,
          createdAt: true,
          rater: { select: { name: true } },
        },
      }),
      prisma.rating.count({ where }),
    ]);

    const breakdown: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const g of groups) {
      breakdown[g.score] = g._count.score;
    }

    return {
      userId: userExists.id,
      displayName: userExists.name.split(' ')[0] ?? userExists.name,
      averageScore: aggregate._avg.score !== null ? Number(aggregate._avg.score.toFixed(2)) : null,
      totalRatings: aggregate._count.score,
      breakdown,
      reviews: reviews.map((r) => ({
        id: r.id,
        direction: r.direction,
        score: r.score,
        reviewText: r.reviewText,
        reviewerFirstName: r.rater.name.split(' ')[0] ?? 'User',
        createdAt: r.createdAt.toISOString(),
      })),
      total,
    };
  }

  async getBookingRatings(actorUserId: string, bookingId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        journey: {
          select: {
            agencyId: true,
            driverProfile: { select: { userId: true } },
          },
        },
      },
    });

    if (!booking) {
      throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
    }

    const isPassenger = booking.passengerUserId === actorUserId;
    const isDriver = booking.journey.driverProfile.userId === actorUserId;
    const isAgencyAdmin = booking.agencyId
      ? (await prisma.agencyMembership.findFirst({
          where: {
            agencyId: booking.agencyId,
            userId: actorUserId,
            isActive: true,
            role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
          },
          select: { id: true },
        })) !== null
      : false;

    if (!isPassenger && !isDriver && !isAgencyAdmin) {
      throw new ForbiddenError(
        'You do not have access to ratings for this booking',
        'RATING_ACCESS_DENIED',
      );
    }

    return prisma.rating.findMany({
      where: { bookingId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        bookingId: true,
        direction: true,
        score: true,
        reviewText: true,
        moderationStatus: true,
        createdAt: true,
      },
    });
  }

  async reportRating(params: {
    actorUserId: string;
    ratingId: string;
    input: ReportRatingBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const rating = await prisma.rating.findUnique({ where: { id: params.ratingId } });
    if (!rating) {
      throw new NotFoundError('Rating not found', 'RATING_NOT_FOUND');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const res = await tx.rating.update({
        where: { id: rating.id },
        data: {
          moderationStatus: RatingModerationStatus.REPORTED,
          reportedByUserId: params.actorUserId,
          reportedReason: params.input.reason,
          reportedAt: new Date(),
        },
      });

      await recordAuditLog(
        {
          actorId: params.actorUserId,
          action: 'rating.reported',
          entityType: 'Rating',
          entityId: rating.id,
          metadata: { reason: params.input.reason },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return res;
    });

    return updated;
  }
}

export const ratingsService = new RatingsService();
