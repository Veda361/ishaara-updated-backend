import { prisma } from '../../config/database.js';
import type { AnalyticsOverviewQuery, AnalyticsPaginatedReportQuery } from './analytics.schema.js';

interface CountBucketRow {
  bucket: string;
  count: bigint;
}

interface ActiveUsersRow {
  dau: bigint;
  wau: bigint;
  mau: bigint;
}

interface BookingMetricsRow {
  total_bookings: bigint;
  confirmed_or_completed_bookings: bigint;
  cancelled_bookings: bigint;
  gross_booking_value_minor: bigint;
  platform_commission_minor: bigint;
  avg_booking_value_minor: number;
}

interface JourneyMetricsRow {
  total_journeys: bigint;
  published_or_active: bigint;
  completed_journeys: bigint;
  cancelled_journeys: bigint;
}

interface PaymentMetricsRow {
  total_attempts: bigint;
  captured_count: bigint;
  captured_volume_minor: bigint;
  failed_count: bigint;
}

interface RefundMetricsRow {
  succeeded_count: bigint;
  refunded_volume_minor: bigint;
}

interface PayableMetricsRow {
  outstanding_driver_payables_minor: bigint;
  outstanding_agency_payables_minor: bigint;
}

interface SupportResolutionRow {
  resolved_count: bigint;
  avg_resolution_hours: number | null;
}

export class AnalyticsService {
  private resolveWindow(query: AnalyticsOverviewQuery): { start: Date; end: Date } {
    const end = query.to ? new Date(query.to) : new Date();
    const start = query.from
      ? new Date(query.from)
      : new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
    return { start, end };
  }

  async getPlatformAnalyticsOverview(query: AnalyticsOverviewQuery) {
    const { start, end } = this.resolveWindow(query);
    const tz = query.timezone;
    const currency = query.currency;

    const [
      activeUsersRows,
      passengerGrowthRows,
      driverGrowthRows,
      agencyGrowthRows,
      journeyTrendRows,
      journeySummaryRows,
      bookingRows,
      paymentRows,
      refundRows,
      payableRows,
      supportRows,
      sosTrendRows,
    ] = await Promise.all([
      prisma.$queryRaw<ActiveUsersRow[]>`
        SELECT
          COUNT(DISTINCT "userId") FILTER (WHERE "createdAt" >= ${end}::timestamptz - interval '1 day') AS dau,
          COUNT(DISTINCT "userId") FILTER (WHERE "createdAt" >= ${end}::timestamptz - interval '7 days') AS wau,
          COUNT(DISTINCT "userId") FILTER (WHERE "createdAt" >= ${end}::timestamptz - interval '30 days') AS mau
        FROM (
          SELECT "userId", "createdAt" FROM "sessions" WHERE "createdAt" >= ${end}::timestamptz - interval '30 days'
          UNION ALL
          SELECT "passengerUserId" AS "userId", "createdAt" FROM "bookings" WHERE "createdAt" >= ${end}::timestamptz - interval '30 days'
          UNION ALL
          SELECT "senderUserId" AS "userId", "createdAt" FROM "messages" WHERE "createdAt" >= ${end}::timestamptz - interval '30 days'
        ) activity
      `,
      prisma.$queryRaw<CountBucketRow[]>`
        SELECT TO_CHAR(DATE_TRUNC('day', "createdAt" AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS bucket, COUNT(*)::bigint AS count
        FROM "users"
        WHERE "globalRole" = 'PASSENGER' AND "createdAt" >= ${start} AND "createdAt" <= ${end}
        GROUP BY 1 ORDER BY 1 ASC
      `,
      prisma.$queryRaw<CountBucketRow[]>`
        SELECT TO_CHAR(DATE_TRUNC('day', "createdAt" AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS bucket, COUNT(*)::bigint AS count
        FROM "driver_profiles"
        WHERE "createdAt" >= ${start} AND "createdAt" <= ${end}
        GROUP BY 1 ORDER BY 1 ASC
      `,
      prisma.$queryRaw<CountBucketRow[]>`
        SELECT TO_CHAR(DATE_TRUNC('day', "createdAt" AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS bucket, COUNT(*)::bigint AS count
        FROM "agencies"
        WHERE "createdAt" >= ${start} AND "createdAt" <= ${end}
        GROUP BY 1 ORDER BY 1 ASC
      `,
      prisma.$queryRaw<CountBucketRow[]>`
        SELECT TO_CHAR(DATE_TRUNC('day', "createdAt" AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS bucket, COUNT(*)::bigint AS count
        FROM "journey_offers"
        WHERE "createdAt" >= ${start} AND "createdAt" <= ${end} AND "status" <> 'DRAFT'
        GROUP BY 1 ORDER BY 1 ASC
      `,
      prisma.$queryRaw<JourneyMetricsRow[]>`
        SELECT
          COUNT(*)::bigint AS total_journeys,
          COUNT(*) FILTER (WHERE "status" IN ('PUBLISHED', 'FULL', 'IN_PROGRESS'))::bigint AS published_or_active,
          COUNT(*) FILTER (WHERE "status" = 'COMPLETED')::bigint AS completed_journeys,
          COUNT(*) FILTER (WHERE "status" = 'CANCELLED')::bigint AS cancelled_journeys
        FROM "journey_offers"
        WHERE "createdAt" >= ${start} AND "createdAt" <= ${end}
      `,
      prisma.$queryRaw<BookingMetricsRow[]>`
        SELECT
          COUNT(*)::bigint AS total_bookings,
          COUNT(*) FILTER (WHERE "status" IN ('CONFIRMED', 'COMPLETED'))::bigint AS confirmed_or_completed_bookings,
          COUNT(*) FILTER (WHERE "status" = 'CANCELLED')::bigint AS cancelled_bookings,
          COALESCE(SUM("totalAmountMinor") FILTER (WHERE "status" IN ('CONFIRMED', 'COMPLETED')), 0)::bigint AS gross_booking_value_minor,
          COALESCE(SUM("platformFeeMinor") FILTER (WHERE "status" IN ('CONFIRMED', 'COMPLETED')), 0)::bigint AS platform_commission_minor,
          COALESCE(AVG("totalAmountMinor") FILTER (WHERE "status" IN ('CONFIRMED', 'COMPLETED')), 0)::float AS avg_booking_value_minor
        FROM "bookings"
        WHERE "currency" = ${currency} AND "createdAt" >= ${start} AND "createdAt" <= ${end}
      `,
      prisma.$queryRaw<PaymentMetricsRow[]>`
        SELECT
          COUNT(*)::bigint AS total_attempts,
          COUNT(*) FILTER (WHERE "status" IN ('CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'))::bigint AS captured_count,
          COALESCE(SUM("amountMinorUnits") FILTER (WHERE "status" IN ('CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED')), 0)::bigint AS captured_volume_minor,
          COUNT(*) FILTER (WHERE "status" = 'FAILED')::bigint AS failed_count
        FROM "payment_transactions"
        WHERE "currency" = ${currency} AND "createdAt" >= ${start} AND "createdAt" <= ${end}
      `,
      prisma.$queryRaw<RefundMetricsRow[]>`
        SELECT
          COUNT(*) FILTER (WHERE "status" = 'SUCCEEDED')::bigint AS succeeded_count,
          COALESCE(SUM("amountMinorUnits") FILTER (WHERE "status" = 'SUCCEEDED'), 0)::bigint AS refunded_volume_minor
        FROM "refund_transactions"
        WHERE "currency" = ${currency} AND "createdAt" >= ${start} AND "createdAt" <= ${end}
      `,
      prisma.$queryRaw<PayableMetricsRow[]>`
        SELECT
          COALESCE(SUM("balanceMinorUnits") FILTER (WHERE "accountType" = 'DRIVER_PAYABLE'), 0)::bigint AS outstanding_driver_payables_minor,
          COALESCE(SUM("balanceMinorUnits") FILTER (WHERE "accountType" = 'AGENCY_PAYABLE'), 0)::bigint AS outstanding_agency_payables_minor
        FROM "ledger_accounts"
        WHERE "currency" = ${currency}
      `,
      prisma.$queryRaw<SupportResolutionRow[]>`
        SELECT
          COUNT(*) FILTER (WHERE "resolvedAt" IS NOT NULL)::bigint AS resolved_count,
          AVG(EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt")) / 3600.0) FILTER (WHERE "resolvedAt" IS NOT NULL)::float AS avg_resolution_hours
        FROM "support_tickets"
        WHERE "createdAt" >= ${start} AND "createdAt" <= ${end}
      `,
      prisma.$queryRaw<CountBucketRow[]>`
        SELECT TO_CHAR(DATE_TRUNC('day', "createdAt" AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS bucket, COUNT(*)::bigint AS count
        FROM "sos_incidents"
        WHERE "createdAt" >= ${start} AND "createdAt" <= ${end}
        GROUP BY 1 ORDER BY 1 ASC
      `,
    ]);

    const activeUsers = activeUsersRows[0] ?? { dau: 0n, wau: 0n, mau: 0n };
    const journey = journeySummaryRows[0] ?? {
      total_journeys: 0n,
      published_or_active: 0n,
      completed_journeys: 0n,
      cancelled_journeys: 0n,
    };
    const booking = bookingRows[0] ?? {
      total_bookings: 0n,
      confirmed_or_completed_bookings: 0n,
      cancelled_bookings: 0n,
      gross_booking_value_minor: 0n,
      platform_commission_minor: 0n,
      avg_booking_value_minor: 0,
    };
    const payment = paymentRows[0] ?? {
      total_attempts: 0n,
      captured_count: 0n,
      captured_volume_minor: 0n,
      failed_count: 0n,
    };
    const refund = refundRows[0] ?? { succeeded_count: 0n, refunded_volume_minor: 0n };
    const payables = payableRows[0] ?? {
      outstanding_driver_payables_minor: 0n,
      outstanding_agency_payables_minor: 0n,
    };
    const support = supportRows[0] ?? { resolved_count: 0n, avg_resolution_hours: null };

    const totalBookingsNum = Number(booking.total_bookings);
    const confirmedNum = Number(booking.confirmed_or_completed_bookings);
    const totalJourneysNum = Number(journey.total_journeys);
    const completedJourneysNum = Number(journey.completed_journeys);
    const cancelledJourneysNum = Number(journey.cancelled_journeys);
    const capturedPaymentsNum = Number(payment.captured_count);
    const paymentAttemptsNum = Number(payment.total_attempts);
    const succeededRefundsNum = Number(refund.succeeded_count);

    return {
      window: {
        from: start.toISOString(),
        to: end.toISOString(),
        timezone: tz,
        currency,
      },
      activeUsers: {
        dau: Number(activeUsers.dau),
        wau: Number(activeUsers.wau),
        mau: Number(activeUsers.mau),
      },
      growthTrends: {
        passengers: passengerGrowthRows.map((r) => ({ date: r.bucket, count: Number(r.count) })),
        drivers: driverGrowthRows.map((r) => ({ date: r.bucket, count: Number(r.count) })),
        agencies: agencyGrowthRows.map((r) => ({ date: r.bucket, count: Number(r.count) })),
      },
      journeys: {
        totalJourneys: totalJourneysNum,
        publishedOrActive: Number(journey.published_or_active),
        completedJourneys: completedJourneysNum,
        cancelledJourneys: cancelledJourneysNum,
        completionRate:
          totalJourneysNum > 0 ? Number((completedJourneysNum / totalJourneysNum).toFixed(4)) : 0,
        cancellationRate:
          totalJourneysNum > 0 ? Number((cancelledJourneysNum / totalJourneysNum).toFixed(4)) : 0,
        publicationTrends: journeyTrendRows.map((r) => ({
          date: r.bucket,
          count: Number(r.count),
        })),
      },
      bookings: {
        totalBookings: totalBookingsNum,
        confirmedOrCompletedBookings: confirmedNum,
        cancelledBookings: Number(booking.cancelled_bookings),
        bookingConversionRate:
          totalBookingsNum > 0 ? Number((confirmedNum / totalBookingsNum).toFixed(4)) : 0,
        cancellationRate:
          totalBookingsNum > 0
            ? Number((Number(booking.cancelled_bookings) / totalBookingsNum).toFixed(4))
            : 0,
        averageBookingValueMinor: Math.round(booking.avg_booking_value_minor),
      },
      financials: {
        currency,
        grossBookingValueMinor: Number(booking.gross_booking_value_minor),
        capturedPaymentsMinor: Number(payment.captured_volume_minor),
        refundsTotalMinor: Number(refund.refunded_volume_minor),
        platformCommissionRevenueMinor: Number(booking.platform_commission_minor),
        outstandingPayablesMinor: {
          driverPayablesMinor: payables.outstanding_driver_payables_minor.toString(),
          agencyPayablesMinor: payables.outstanding_agency_payables_minor.toString(),
          totalPayablesMinor: (
            payables.outstanding_driver_payables_minor + payables.outstanding_agency_payables_minor
          ).toString(),
        },
        paymentSuccessRate:
          paymentAttemptsNum > 0
            ? Number((capturedPaymentsNum / paymentAttemptsNum).toFixed(4))
            : 0,
        refundRate:
          capturedPaymentsNum > 0
            ? Number((succeededRefundsNum / capturedPaymentsNum).toFixed(4))
            : 0,
      },
      operations: {
        supportResolvedCount: Number(support.resolved_count),
        supportAvgResolutionTimeHours:
          support.avg_resolution_hours !== null
            ? Number(support.avg_resolution_hours.toFixed(2))
            : null,
        sosIncidentTrends: sosTrendRows.map((r) => ({ date: r.bucket, count: Number(r.count) })),
      },
    };
  }

  async getDriverUtilizationReport(query: AnalyticsPaginatedReportQuery) {
    const { start, end } = this.resolveWindow(query);
    const offset = (query.page - 1) * query.limit;

    const [rows, countRows] = await Promise.all([
      prisma.$queryRaw<
        Array<{
          driver_profile_id: string;
          driver_name: string;
          total_journeys: bigint;
          completed_journeys: bigint;
          published_seats: bigint;
          confirmed_seats: bigint;
        }>
      >`
        SELECT
          dp."id"::text AS driver_profile_id,
          u."name" AS driver_name,
          COUNT(DISTINCT jo."id")::bigint AS total_journeys,
          COUNT(DISTINCT jo."id") FILTER (WHERE jo."status" = 'COMPLETED')::bigint AS completed_journeys,
          COALESCE(SUM(jo."publishedSeats"), 0)::bigint AS published_seats,
          COALESCE(SUM(jo."reservedSeats"), 0)::bigint AS confirmed_seats
        FROM "driver_profiles" dp
        JOIN "users" u ON u."id" = dp."userId"
        LEFT JOIN "journey_offers" jo
          ON jo."driverProfileId" = dp."id"
          AND jo."createdAt" >= ${start}
          AND jo."createdAt" <= ${end}
        WHERE dp."isPlatformApproved" = true
        GROUP BY dp."id", u."name"
        ORDER BY completed_journeys DESC, total_journeys DESC
        LIMIT ${query.limit} OFFSET ${offset}
      `,
      prisma.$queryRaw<Array<{ total: bigint }>>`
        SELECT COUNT(*)::bigint AS total FROM "driver_profiles" WHERE "isPlatformApproved" = true
      `,
    ]);

    return {
      items: rows.map((r) => {
        const pubSeats = Number(r.published_seats);
        const bookedSeats = Number(r.confirmed_seats);
        return {
          driverProfileId: r.driver_profile_id,
          driverName: r.driver_name,
          totalJourneys: Number(r.total_journeys),
          completedJourneys: Number(r.completed_journeys),
          publishedSeats: pubSeats,
          bookedSeats,
          seatUtilizationRate: pubSeats > 0 ? Number((bookedSeats / pubSeats).toFixed(4)) : 0,
        };
      }),
      total: Number(countRows[0]?.total ?? 0n),
    };
  }

  async getAgencyPerformanceReport(query: AnalyticsPaginatedReportQuery) {
    const { start, end } = this.resolveWindow(query);
    const offset = (query.page - 1) * query.limit;

    const [rows, countRows] = await Promise.all([
      prisma.$queryRaw<
        Array<{
          agency_id: string;
          agency_name: string;
          total_journeys: bigint;
          completed_journeys: bigint;
          confirmed_bookings: bigint;
          gross_booking_value_minor: bigint;
          platform_fee_minor: bigint;
        }>
      >`
        SELECT
          a."id"::text AS agency_id,
          a."name" AS agency_name,
          COUNT(DISTINCT jo."id")::bigint AS total_journeys,
          COUNT(DISTINCT jo."id") FILTER (WHERE jo."status" = 'COMPLETED')::bigint AS completed_journeys,
          COUNT(DISTINCT b."id") FILTER (WHERE b."status" IN ('CONFIRMED', 'COMPLETED'))::bigint AS confirmed_bookings,
          COALESCE(SUM(b."totalAmountMinor") FILTER (WHERE b."status" IN ('CONFIRMED', 'COMPLETED') AND b."currency" = ${query.currency}), 0)::bigint AS gross_booking_value_minor,
          COALESCE(SUM(b."platformFeeMinor") FILTER (WHERE b."status" IN ('CONFIRMED', 'COMPLETED') AND b."currency" = ${query.currency}), 0)::bigint AS platform_fee_minor
        FROM "agencies" a
        LEFT JOIN "journey_offers" jo
          ON jo."agencyId" = a."id" AND jo."createdAt" >= ${start} AND jo."createdAt" <= ${end}
        LEFT JOIN "bookings" b
          ON b."agencyId" = a."id" AND b."createdAt" >= ${start} AND b."createdAt" <= ${end}
        GROUP BY a."id", a."name"
        ORDER BY gross_booking_value_minor DESC, total_journeys DESC
        LIMIT ${query.limit} OFFSET ${offset}
      `,
      prisma.$queryRaw<Array<{ total: bigint }>>`
        SELECT COUNT(*)::bigint AS total FROM "agencies"
      `,
    ]);

    return {
      items: rows.map((r) => ({
        agencyId: r.agency_id,
        agencyName: r.agency_name,
        totalJourneys: Number(r.total_journeys),
        completedJourneys: Number(r.completed_journeys),
        confirmedBookings: Number(r.confirmed_bookings),
        currency: query.currency,
        grossBookingValueMinor: Number(r.gross_booking_value_minor),
        platformFeeMinor: Number(r.platform_fee_minor),
      })),
      total: Number(countRows[0]?.total ?? 0n),
    };
  }

  async getTenantSafeAgencyAnalytics(agencyId: string, query: AnalyticsOverviewQuery) {
    const { start, end } = this.resolveWindow(query);

    const [journeyRows, bookingRows, payableAccount] = await Promise.all([
      prisma.$queryRaw<JourneyMetricsRow[]>`
        SELECT
          COUNT(*)::bigint AS total_journeys,
          COUNT(*) FILTER (WHERE "status" IN ('PUBLISHED', 'FULL', 'IN_PROGRESS'))::bigint AS published_or_active,
          COUNT(*) FILTER (WHERE "status" = 'COMPLETED')::bigint AS completed_journeys,
          COUNT(*) FILTER (WHERE "status" = 'CANCELLED')::bigint AS cancelled_journeys
        FROM "journey_offers"
        WHERE "agencyId" = ${agencyId}::uuid AND "createdAt" >= ${start} AND "createdAt" <= ${end}
      `,
      prisma.$queryRaw<BookingMetricsRow[]>`
        SELECT
          COUNT(*)::bigint AS total_bookings,
          COUNT(*) FILTER (WHERE "status" IN ('CONFIRMED', 'COMPLETED'))::bigint AS confirmed_or_completed_bookings,
          COUNT(*) FILTER (WHERE "status" = 'CANCELLED')::bigint AS cancelled_bookings,
          COALESCE(SUM("totalAmountMinor") FILTER (WHERE "status" IN ('CONFIRMED', 'COMPLETED')), 0)::bigint AS gross_booking_value_minor,
          COALESCE(SUM("platformFeeMinor") FILTER (WHERE "status" IN ('CONFIRMED', 'COMPLETED')), 0)::bigint AS platform_commission_minor,
          COALESCE(AVG("totalAmountMinor") FILTER (WHERE "status" IN ('CONFIRMED', 'COMPLETED')), 0)::float AS avg_booking_value_minor
        FROM "bookings"
        WHERE "agencyId" = ${agencyId}::uuid AND "currency" = ${query.currency} AND "createdAt" >= ${start} AND "createdAt" <= ${end}
      `,
      prisma.ledgerAccount.findUnique({
        where: { code: `AGENCY_PAYABLE:${agencyId}:${query.currency}` },
        select: { balanceMinorUnits: true },
      }),
    ]);

    const j = journeyRows[0] ?? {
      total_journeys: 0n,
      published_or_active: 0n,
      completed_journeys: 0n,
      cancelled_journeys: 0n,
    };
    const b = bookingRows[0] ?? {
      total_bookings: 0n,
      confirmed_or_completed_bookings: 0n,
      cancelled_bookings: 0n,
      gross_booking_value_minor: 0n,
      platform_commission_minor: 0n,
      avg_booking_value_minor: 0,
    };

    return {
      agencyId,
      window: {
        from: start.toISOString(),
        to: end.toISOString(),
        timezone: query.timezone,
        currency: query.currency,
      },
      journeys: {
        totalJourneys: Number(j.total_journeys),
        publishedOrActive: Number(j.published_or_active),
        completedJourneys: Number(j.completed_journeys),
        cancelledJourneys: Number(j.cancelled_journeys),
      },
      bookings: {
        totalBookings: Number(b.total_bookings),
        confirmedOrCompletedBookings: Number(b.confirmed_or_completed_bookings),
        cancelledBookings: Number(b.cancelled_bookings),
        grossBookingValueMinor: Number(b.gross_booking_value_minor),
        platformFeeDeductedMinor: Number(b.platform_commission_minor),
        averageBookingValueMinor: Math.round(b.avg_booking_value_minor),
      },
      agencyPayableBalanceMinor: (payableAccount?.balanceMinorUnits ?? 0n).toString(),
    };
  }
}

export const analyticsService = new AnalyticsService();
