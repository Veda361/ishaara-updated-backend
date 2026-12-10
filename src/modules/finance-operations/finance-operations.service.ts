import type { z } from 'zod';
import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  BookingStatus,
  LedgerAccountType,
  PaymentStatus,
  RefundStatus,
  SettlementStatus,
} from '../../generated/prisma/enums.js';
import type {
  failedPaymentsQuerySchema,
  financeDateRangeQuerySchema,
  financePaginatedQuerySchema,
  refundMonitorQuerySchema,
  settlementMonitorQuerySchema,
} from './finance-operations.schema.js';

function buildDateRangeFilter(from?: string, to?: string) {
  if (!from && !to) {
    return undefined;
  }
  return {
    ...(from ? { gte: new Date(from) } : {}),
    ...(to ? { lte: new Date(to) } : {}),
  };
}

export class FinanceOperationsService {
  async getDashboardSummary(query: z.infer<typeof financeDateRangeQuerySchema>) {
    const createdAt = buildDateRangeFilter(query.from, query.to);
    const currencyFilter = query.currency ? { currency: query.currency } : {};

    const [
      paymentsByStatusAndCurrency,
      refundsByStatusAndCurrency,
      bookingsGrossAgg,
      settlementsByStatusAndCurrency,
      payablesByAccountType,
    ] = await Promise.all([
      prisma.paymentTransaction.groupBy({
        by: ['currency', 'status'],
        where: { ...currencyFilter, ...(createdAt ? { createdAt } : {}) },
        _count: { id: true },
        _sum: { amountMinorUnits: true },
      }),
      prisma.refundTransaction.groupBy({
        by: ['currency', 'status'],
        where: { ...currencyFilter, ...(createdAt ? { createdAt } : {}) },
        _count: { id: true },
        _sum: { amountMinorUnits: true },
      }),
      prisma.booking.groupBy({
        by: ['currency'],
        where: {
          ...currencyFilter,
          status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] },
          ...(createdAt ? { createdAt } : {}),
        },
        _count: { id: true },
        _sum: { totalAmountMinor: true, subtotalMinor: true, platformFeeMinor: true },
      }),
      prisma.settlementRecord.groupBy({
        by: ['currency', 'status'],
        where: { ...currencyFilter, ...(createdAt ? { createdAt } : {}) },
        _count: { id: true },
        _sum: { netPayoutMinor: true, commissionAmountMinor: true },
      }),
      prisma.ledgerAccount.groupBy({
        by: ['currency', 'accountType'],
        where: currencyFilter,
        _sum: { balanceMinorUnits: true },
        _count: { id: true },
      }),
    ]);

    return {
      filters: {
        from: query.from ?? null,
        to: query.to ?? null,
        currency: query.currency ?? 'ALL',
      },
      automatedBankPayoutsEnabled: false,
      paymentsByCurrencyAndStatus: paymentsByStatusAndCurrency.map((r) => ({
        currency: r.currency,
        status: r.status,
        count: r._count.id,
        amountMinor: r._sum.amountMinorUnits ?? 0,
      })),
      bookingsAndPlatformCommissionByCurrency: bookingsGrossAgg.map((b) => ({
        currency: b.currency,
        confirmedOrCompletedBookings: b._count.id,
        grossBookingValueMinor: b._sum.totalAmountMinor ?? 0,
        fareSubtotalMinor: b._sum.subtotalMinor ?? 0,
        platformCommissionMinor: b._sum.platformFeeMinor ?? 0,
      })),
      refundsByCurrencyAndStatus: refundsByStatusAndCurrency.map((r) => ({
        currency: r.currency,
        status: r.status,
        count: r._count.id,
        amountMinor: r._sum.amountMinorUnits ?? 0,
      })),
      settlementsByCurrencyAndStatus: settlementsByStatusAndCurrency.map((s) => ({
        currency: s.currency,
        status: s.status,
        count: s._count.id,
        netPayoutMinor: (s._sum.netPayoutMinor ?? 0n).toString(),
        commissionAmountMinor: (s._sum.commissionAmountMinor ?? 0n).toString(),
      })),
      ledgerAccountBalancesByCurrency: payablesByAccountType.map((a) => ({
        currency: a.currency,
        accountType: a.accountType,
        accountCount: a._count.id,
        balanceMinorUnits: (a._sum.balanceMinorUnits ?? 0n).toString(),
      })),
    };
  }

  async listFailedPayments(query: z.infer<typeof failedPaymentsQuerySchema>) {
    const createdAt = buildDateRangeFilter(query.from, query.to);
    const where: Prisma.PaymentTransactionWhereInput = {
      status: query.status ?? PaymentStatus.FAILED,
      ...(query.currency ? { currency: query.currency } : {}),
      ...(query.providerName ? { providerName: query.providerName } : {}),
      ...(createdAt ? { createdAt } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.paymentTransaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          booking: {
            select: { id: true, status: true, agencyId: true, totalAmountMinor: true },
          },
        },
      }),
      prisma.paymentTransaction.count({ where }),
    ]);
    return { items, total };
  }

  async monitorRefunds(query: z.infer<typeof refundMonitorQuerySchema>) {
    const createdAt = buildDateRangeFilter(query.from, query.to);
    const where: Prisma.RefundTransactionWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.currency ? { currency: query.currency } : {}),
      ...(createdAt ? { createdAt } : {}),
    };

    const [items, total, grouped] = await Promise.all([
      prisma.refundTransaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.refundTransaction.count({ where }),
      prisma.refundTransaction.groupBy({
        by: ['currency', 'status'],
        where,
        _count: { id: true },
        _sum: { amountMinorUnits: true },
      }),
    ]);

    return {
      items,
      total,
      summary: grouped.map((g) => ({
        currency: g.currency,
        status: g.status,
        count: g._count.id,
        amountMinor: g._sum.amountMinorUnits ?? 0,
      })),
    };
  }

  async monitorSettlements(query: z.infer<typeof settlementMonitorQuerySchema>) {
    const createdAt = buildDateRangeFilter(query.from, query.to);
    const where: Prisma.SettlementRecordWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.currency ? { currency: query.currency } : {}),
      ...(createdAt ? { createdAt } : {}),
    };

    const [rows, total, grouped] = await Promise.all([
      prisma.settlementRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.settlementRecord.count({ where }),
      prisma.settlementRecord.groupBy({
        by: ['currency', 'status'],
        where,
        _count: { id: true },
        _sum: { netPayoutMinor: true },
      }),
    ]);

    return {
      items: rows.map((r) => ({
        ...r,
        grossAmountMinor: r.grossAmountMinor.toString(),
        commissionAmountMinor: r.commissionAmountMinor.toString(),
        netPayoutMinor: r.netPayoutMinor.toString(),
      })),
      total,
      summary: grouped.map((g) => ({
        currency: g.currency,
        status: g.status,
        count: g._count.id,
        netPayoutMinor: (g._sum.netPayoutMinor ?? 0n).toString(),
      })),
    };
  }

  async getAgencyPayablesReport(query: z.infer<typeof financePaginatedQuerySchema>) {
    const where: Prisma.LedgerAccountWhereInput = {
      accountType: LedgerAccountType.AGENCY_PAYABLE,
      ...(query.currency ? { currency: query.currency } : {}),
    };

    const [accounts, total] = await Promise.all([
      prisma.ledgerAccount.findMany({
        where,
        orderBy: { balanceMinorUnits: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          agency: { select: { id: true, name: true, displayName: true, operationalStatus: true } },
        },
      }),
      prisma.ledgerAccount.count({ where }),
    ]);

    return {
      items: accounts.map((acc) => ({
        ledgerAccountId: acc.id,
        code: acc.code,
        agencyId: acc.agencyId,
        agency: acc.agency,
        currency: acc.currency,
        payableBalanceMinor: acc.balanceMinorUnits.toString(),
        updatedAt: acc.updatedAt,
      })),
      total,
    };
  }

  async getDriverPayablesReport(query: z.infer<typeof financePaginatedQuerySchema>) {
    const where: Prisma.LedgerAccountWhereInput = {
      accountType: LedgerAccountType.DRIVER_PAYABLE,
      ...(query.currency ? { currency: query.currency } : {}),
    };

    const [accounts, total] = await Promise.all([
      prisma.ledgerAccount.findMany({
        where,
        orderBy: { balanceMinorUnits: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          ownerUser: { select: { id: true, name: true, email: true, accountStatus: true } },
        },
      }),
      prisma.ledgerAccount.count({ where }),
    ]);

    return {
      items: accounts.map((acc) => ({
        ledgerAccountId: acc.id,
        code: acc.code,
        driverUserId: acc.ownerUserId,
        driverUser: acc.ownerUser,
        currency: acc.currency,
        payableBalanceMinor: acc.balanceMinorUnits.toString(),
        updatedAt: acc.updatedAt,
      })),
      total,
    };
  }

  async getCommissionReport(query: z.infer<typeof financeDateRangeQuerySchema>) {
    const createdAt = buildDateRangeFilter(query.from, query.to);
    const currencyFilter = query.currency ? { currency: query.currency } : {};

    const [bookingAgg, settlementAgg, refundAgg] = await Promise.all([
      prisma.booking.groupBy({
        by: ['currency'],
        where: {
          ...currencyFilter,
          status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] },
          ...(createdAt ? { createdAt } : {}),
        },
        _count: { id: true },
        _sum: { subtotalMinor: true, platformFeeMinor: true, totalAmountMinor: true },
      }),
      prisma.settlementRecord.groupBy({
        by: ['currency'],
        where: {
          ...currencyFilter,
          status: {
            in: [SettlementStatus.SETTLED, SettlementStatus.PENDING, SettlementStatus.PROCESSING],
          },
          ...(createdAt ? { createdAt } : {}),
        },
        _sum: { commissionAmountMinor: true, grossAmountMinor: true, netPayoutMinor: true },
      }),
      prisma.refundTransaction.groupBy({
        by: ['currency'],
        where: {
          ...currencyFilter,
          status: RefundStatus.SUCCEEDED,
          ...(createdAt ? { createdAt } : {}),
        },
        _sum: { amountMinorUnits: true },
      }),
    ]);

    return {
      filters: {
        from: query.from ?? null,
        to: query.to ?? null,
        currency: query.currency ?? 'ALL',
      },
      currencies: bookingAgg.map((row) => {
        const settle = settlementAgg.find((s) => s.currency === row.currency);
        const refund = refundAgg.find((r) => r.currency === row.currency);
        return {
          currency: row.currency,
          bookingCount: row._count.id,
          grossBookingValueMinor: row._sum.totalAmountMinor ?? 0,
          fareSubtotalMinor: row._sum.subtotalMinor ?? 0,
          platformCommissionMinor: row._sum.platformFeeMinor ?? 0,
          agencySettlementCommissionMinor: (settle?._sum.commissionAmountMinor ?? 0n).toString(),
          refundedAmountMinor: refund?._sum.amountMinorUnits ?? 0,
        };
      }),
    };
  }
}

export const financeOperationsService = new FinanceOperationsService();
