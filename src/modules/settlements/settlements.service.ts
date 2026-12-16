import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { LedgerAccountType, SettlementStatus } from '../../generated/prisma/enums.js';
import { enqueueSettlementProcessingJob } from '../../jobs/producers/phase4-jobs.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import { ledgerService } from '../ledger/ledger.service.js';
import type { PrepareAgencySettlementInput } from './settlements.schema.js';
import type {
  LedgerTransactionView,
  SettlementRecordView,
  SettlementSummaryView,
} from './settlements.types.js';

function mapSettlement(row: {
  id: string;
  agencyId: string | null;
  driverProfileId: string | null;
  ledgerAccountId: string;
  periodStart: Date;
  periodEnd: Date;
  grossAmountMinor: bigint;
  commissionAmountMinor: bigint;
  netPayoutMinor: bigint;
  currency: string;
  status: SettlementStatus;
  settledAt: Date | null;
  createdAt: Date;
}): SettlementRecordView {
  return {
    id: row.id,
    agencyId: row.agencyId,
    driverProfileId: row.driverProfileId,
    ledgerAccountId: row.ledgerAccountId,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    grossAmountMinor: row.grossAmountMinor.toString(),
    commissionAmountMinor: row.commissionAmountMinor.toString(),
    netPayoutMinor: row.netPayoutMinor.toString(),
    currency: row.currency,
    status: row.status,
    settledAt: row.settledAt,
    createdAt: row.createdAt,
  };
}

export class SettlementsService {
  private async buildAccountEarningsSummary(params: {
    account: { id: string; balanceMinorUnits: bigint; currency: string } | null;
    settlementWhere: Prisma.SettlementRecordWhereInput;
    page: number;
    limit: number;
  }): Promise<SettlementSummaryView> {
    const [rows, groupedSettlements] = await Promise.all([
      prisma.settlementRecord.findMany({
        where: params.settlementWhere,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      prisma.settlementRecord.groupBy({
        by: ['status'],
        where: params.settlementWhere,
        _sum: { netPayoutMinor: true },
      }),
    ]);

    let pendingSettlementsMinor = 0n;
    let completedSettlementsMinor = 0n;
    for (const bucket of groupedSettlements) {
      const amount = bucket._sum.netPayoutMinor ?? 0n;
      if (
        bucket.status === SettlementStatus.PENDING ||
        bucket.status === SettlementStatus.PROCESSING
      ) {
        pendingSettlementsMinor += amount;
      } else if (bucket.status === SettlementStatus.SETTLED) {
        completedSettlementsMinor += amount;
      }
    }

    if (!params.account) {
      return {
        payableBalanceMinor: '0',
        currency: 'INR',
        grossEarningsMinor: '0',
        commissionMinor: '0',
        netEarningsMinor: '0',
        pendingSettlementsMinor: pendingSettlementsMinor.toString(),
        completedSettlementsMinor: completedSettlementsMinor.toString(),
        settlements: rows.map(mapSettlement),
        transactions: [],
      };
    }

    const accountId = params.account.id;
    const [ledgerRows, earningsTotals] = await Promise.all([
      prisma.ledgerEntry.findMany({
        where: { accountId },
        include: {
          journalEntry: {
            select: {
              id: true,
              referenceType: true,
              referenceId: true,
              description: true,
              currency: true,
              createdAt: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      prisma.$queryRaw<Array<{ netEarningsMinor: string; commissionMinor: string }>>`
        WITH account_journals AS (
          SELECT DISTINCT le."journalEntryId"
          FROM "ledger_entries" le
          INNER JOIN "ledger_journal_entries" lje ON lje."id" = le."journalEntryId"
          WHERE le."accountId" = ${accountId}::uuid
            AND lje."referenceType" IN ('PAYMENT_CAPTURE', 'PAYMENT_REFUND')
        )
        SELECT
          COALESCE(SUM(CASE
            WHEN le."accountId" = ${accountId}::uuid
            THEN CASE WHEN le."direction" = 'CREDIT' THEN le."amountMinorUnits" ELSE -le."amountMinorUnits" END
            ELSE 0
          END), 0)::text AS "netEarningsMinor",
          COALESCE(SUM(CASE
            WHEN la."accountType" IN ('PLATFORM_REVENUE', 'AGENCY_PAYABLE') AND la."id" <> ${accountId}::uuid
            THEN CASE WHEN le."direction" = 'CREDIT' THEN le."amountMinorUnits" ELSE -le."amountMinorUnits" END
            ELSE 0
          END), 0)::text AS "commissionMinor"
        FROM "ledger_entries" le
        INNER JOIN account_journals aj ON aj."journalEntryId" = le."journalEntryId"
        INNER JOIN "ledger_accounts" la ON la."id" = le."accountId"
      `,
    ]);

    const netEarningsMinor = BigInt(earningsTotals[0]?.netEarningsMinor ?? '0');
    const commissionMinor = BigInt(earningsTotals[0]?.commissionMinor ?? '0');
    const grossEarningsMinor = netEarningsMinor + commissionMinor;

    const transactions: LedgerTransactionView[] = ledgerRows.map((entry) => ({
      id: entry.id,
      journalEntryId: entry.journalEntry.id,
      referenceType: entry.journalEntry.referenceType,
      referenceId: entry.journalEntry.referenceId,
      description: entry.journalEntry.description,
      direction: entry.direction,
      amountMinorUnits: entry.amountMinorUnits.toString(),
      currency: entry.journalEntry.currency,
      createdAt: entry.createdAt,
    }));

    return {
      payableBalanceMinor: params.account.balanceMinorUnits.toString(),
      currency: params.account.currency,
      grossEarningsMinor: grossEarningsMinor.toString(),
      commissionMinor: commissionMinor.toString(),
      netEarningsMinor: netEarningsMinor.toString(),
      pendingSettlementsMinor: pendingSettlementsMinor.toString(),
      completedSettlementsMinor: completedSettlementsMinor.toString(),
      settlements: rows.map(mapSettlement),
      transactions,
    };
  }

  async getDriverSettlements(params: {
    userId: string;
    page: number;
    limit: number;
  }): Promise<SettlementSummaryView> {
    const driver = await prisma.driverProfile.findUnique({
      where: { userId: params.userId },
      select: { id: true },
    });

    if (!driver) {
      throw new NotFoundError('Driver profile not found', 'DRIVER_NOT_FOUND');
    }

    const account = await prisma.ledgerAccount.findUnique({
      where: { code: `DRIVER_PAYABLE:${params.userId}:INR` },
      select: { id: true, balanceMinorUnits: true, currency: true },
    });

    return this.buildAccountEarningsSummary({
      account,
      settlementWhere: { driverProfileId: driver.id },
      page: params.page,
      limit: params.limit,
    });
  }

  async getAgencySettlements(params: {
    agencyId: string;
    page: number;
    limit: number;
  }): Promise<SettlementSummaryView> {
    const account = await prisma.ledgerAccount.findUnique({
      where: { code: `AGENCY_PAYABLE:${params.agencyId}:INR` },
      select: { id: true, balanceMinorUnits: true, currency: true },
    });

    return this.buildAccountEarningsSummary({
      account,
      settlementWhere: { agencyId: params.agencyId },
      page: params.page,
      limit: params.limit,
    });
  }

  async prepareAgencySettlement(params: {
    agencyId: string;
    actorUserId: string;
    input: PrepareAgencySettlementInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<SettlementRecordView> {
    const start = new Date(params.input.periodStart);
    const end = new Date(params.input.periodEnd);
    if (end <= start) {
      throw new BadRequestError('periodEnd must be after periodStart');
    }

    const idempotencyKey = `settlement:agency:${params.agencyId}:${start.toISOString()}:${end.toISOString()}:${params.input.currency}`;

    const settlementRecord = await prisma.$transaction(async (tx) => {
      const existing = await tx.settlementRecord.findUnique({
        where: { idempotencyKey },
      });
      if (existing) {
        return { record: mapSettlement(existing), created: false };
      }

      const account = await ledgerService.ensureAccount(
        {
          code: `AGENCY_PAYABLE:${params.agencyId}:${params.input.currency}`,
          name: `Agency Payable (${params.input.currency})`,
          accountType: LedgerAccountType.AGENCY_PAYABLE,
          currency: params.input.currency,
          agencyId: params.agencyId,
        },
        tx,
      );

      const lockedAccounts = await tx.$queryRaw<Array<{ balanceMinorUnits: bigint }>>`
        SELECT "balanceMinorUnits"
        FROM "ledger_accounts"
        WHERE "id" = ${account.id}::uuid
        FOR UPDATE
      `;
      const lockedBalance = lockedAccounts[0]?.balanceMinorUnits ?? account.balanceMinorUnits;

      const reservedAgg = await tx.settlementRecord.aggregate({
        where: {
          ledgerAccountId: account.id,
          status: { in: [SettlementStatus.PENDING, SettlementStatus.PROCESSING] },
        },
        _sum: { netPayoutMinor: true },
      });
      const reservedPendingMinor = reservedAgg._sum.netPayoutMinor ?? 0n;
      const settleableMinor = lockedBalance - reservedPendingMinor;

      if (settleableMinor <= 0n) {
        throw new ConflictError(
          'No unencumbered positive payable balance available for settlement',
          'NO_SETTLEABLE_BALANCE',
        );
      }

      const settlement = await tx.settlementRecord.create({
        data: {
          agencyId: params.agencyId,
          ledgerAccountId: account.id,
          periodStart: start,
          periodEnd: end,
          grossAmountMinor: settleableMinor,
          commissionAmountMinor: 0n,
          netPayoutMinor: settleableMinor,
          currency: params.input.currency,
          status: SettlementStatus.PENDING,
          idempotencyKey,
        },
      });

      await recordAuditLog(
        {
          actorId: params.actorUserId,
          agencyId: params.agencyId,
          action: 'SETTLEMENT_PREPARED',
          entityType: 'SettlementRecord',
          entityId: settlement.id,
          metadata: {
            netPayoutMinor: settlement.netPayoutMinor.toString(),
            currency: settlement.currency,
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return { record: mapSettlement(settlement), created: true };
    });

    if (settlementRecord.created) {
      await enqueueSettlementProcessingJob({
        settlementId: settlementRecord.record.id,
        agencyId: params.agencyId,
      });
    }

    return settlementRecord.record;
  }
}

export const settlementsService = new SettlementsService();
