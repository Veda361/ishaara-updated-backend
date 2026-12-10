import { prisma } from '../../config/database.js';
import { LedgerAccountType, SettlementStatus } from '../../generated/prisma/enums.js';
import { enqueueSettlementProcessingJob } from '../../jobs/producers/phase4-jobs.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import { ledgerService } from '../ledger/ledger.service.js';
import type { PrepareAgencySettlementInput } from './settlements.schema.js';
import type { SettlementRecordView, SettlementSummaryView } from './settlements.types.js';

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
      select: { balanceMinorUnits: true, currency: true },
    });

    const rows = await prisma.settlementRecord.findMany({
      where: { driverProfileId: driver.id },
      orderBy: { createdAt: 'desc' },
      skip: (params.page - 1) * params.limit,
      take: params.limit,
    });

    return {
      payableBalanceMinor: (account?.balanceMinorUnits ?? 0n).toString(),
      currency: account?.currency ?? 'INR',
      settlements: rows.map(mapSettlement),
    };
  }

  async getAgencySettlements(params: {
    agencyId: string;
    page: number;
    limit: number;
  }): Promise<SettlementSummaryView> {
    const account = await prisma.ledgerAccount.findUnique({
      where: { code: `AGENCY_PAYABLE:${params.agencyId}:INR` },
      select: { balanceMinorUnits: true, currency: true },
    });

    const rows = await prisma.settlementRecord.findMany({
      where: { agencyId: params.agencyId },
      orderBy: { createdAt: 'desc' },
      skip: (params.page - 1) * params.limit,
      take: params.limit,
    });

    return {
      payableBalanceMinor: (account?.balanceMinorUnits ?? 0n).toString(),
      currency: account?.currency ?? 'INR',
      settlements: rows.map(mapSettlement),
    };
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
