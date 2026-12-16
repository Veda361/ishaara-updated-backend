import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { BookingStatus } from '../../generated/prisma/enums.js';

export const BOOKING_DETAIL_INCLUDE = {
  passenger: {
    select: {
      id: true,
      name: true,
      phoneNumber: true,
    },
  },
  journey: {
    select: {
      id: true,
      originLabel: true,
      destinationLabel: true,
      departureTime: true,
      status: true,
      driverProfileId: true,
      agencyId: true,
      driverProfile: {
        select: {
          id: true,
          userId: true,
          verificationStatus: true,
          onboardingStatus: true,
          user: {
            select: {
              id: true,
              accountStatus: true,
            },
          },
        },
      },
      agency: {
        select: {
          id: true,
          isActive: true,
          operationalStatus: true,
          verificationStatus: true,
        },
      },
    },
  },
  seatReservation: true,
  statusHistory: {
    orderBy: { createdAt: 'asc' as const },
  },
  payments: {
    orderBy: { createdAt: 'desc' as const },
    take: 5,
  },
  refunds: {
    orderBy: { createdAt: 'desc' as const },
    take: 5,
  },
} as const;

export type BookingDetailRecord = Prisma.BookingGetPayload<{
  include: typeof BOOKING_DETAIL_INCLUDE;
}>;

export class BookingsRepository {
  async findByIdempotencyKey(idempotencyKey: string): Promise<BookingDetailRecord | null> {
    return prisma.booking.findUnique({
      where: { idempotencyKey },
      include: BOOKING_DETAIL_INCLUDE,
    });
  }

  async findById(
    bookingId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<BookingDetailRecord | null> {
    const client = tx ?? prisma;
    return client.booking.findUnique({
      where: { id: bookingId },
      include: BOOKING_DETAIL_INCLUDE,
    });
  }

  async lockBookingRow(
    tx: Prisma.TransactionClient,
    bookingId: string,
  ): Promise<{
    id: string;
    status: BookingStatus;
    journeyId: string;
    passengerUserId: string;
  } | null> {
    const rows = await tx.$queryRaw<
      Array<{ id: string; status: BookingStatus; journeyId: string; passengerUserId: string }>
    >`
      SELECT "id", "status", "journeyId", "passengerUserId"
      FROM "bookings"
      WHERE "id" = ${bookingId}::uuid
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  async listByPassenger(params: {
    passengerUserId: string;
    status?: BookingStatus;
    page: number;
    limit: number;
  }): Promise<{ items: BookingDetailRecord[]; total: number }> {
    const where: Prisma.BookingWhereInput = {
      passengerUserId: params.passengerUserId,
      ...(params.status ? { status: params.status } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        include: BOOKING_DETAIL_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      prisma.booking.count({ where }),
    ]);

    return { items, total };
  }

  async listByDriverUser(params: {
    driverUserId: string;
    status?: BookingStatus;
    page: number;
    limit: number;
  }): Promise<{ items: BookingDetailRecord[]; total: number }> {
    const where: Prisma.BookingWhereInput = {
      journey: {
        driverProfile: {
          userId: params.driverUserId,
        },
      },
      ...(params.status ? { status: params.status } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        include: BOOKING_DETAIL_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      prisma.booking.count({ where }),
    ]);

    return { items, total };
  }

  async listByAgency(params: {
    agencyId: string;
    status?: BookingStatus;
    page: number;
    limit: number;
  }): Promise<{ items: BookingDetailRecord[]; total: number }> {
    const where: Prisma.BookingWhereInput = {
      agencyId: params.agencyId,
      ...(params.status ? { status: params.status } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        include: BOOKING_DETAIL_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      prisma.booking.count({ where }),
    ]);

    return { items, total };
  }
}

export const bookingsRepository = new BookingsRepository();
