import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  DiscrepancyResolutionStatus,
  DiscrepancyType,
  PaymentStatus,
  ReconciliationStatus,
} from '../../generated/prisma/enums.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAdminAction } from '../../shared/utils/audit-log.js';
import { ledgerService } from '../ledger/ledger.service.js';
import type { AdminActor } from '../admin/admin.service.js';
import type {
  listReconciliationsQuerySchema,
  ResolveDiscrepancyBody,
  RunReconciliationBody,
} from './reconciliation.schema.js';
import type { z } from 'zod';

function doesGatewayStatusMatchPlatform(
  platformStatus: PaymentStatus,
  gatewayStatus: 'created' | 'pending' | 'captured' | 'failed',
): boolean {
  switch (gatewayStatus) {
    case 'captured':
      return (
        platformStatus === PaymentStatus.CAPTURED ||
        platformStatus === PaymentStatus.PARTIALLY_REFUNDED ||
        platformStatus === PaymentStatus.REFUNDED
      );
    case 'failed':
      return platformStatus === PaymentStatus.FAILED;
    case 'created':
      return platformStatus === PaymentStatus.CREATED;
    case 'pending':
      return (
        platformStatus === PaymentStatus.PENDING || platformStatus === PaymentStatus.AUTHORIZED
      );
  }
}

function formatDiscrepancy(row: {
  id: string;
  reconciliationId: string;
  paymentTransactionId: string | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  discrepancyType: DiscrepancyType;
  platformAmountMinor: bigint | null;
  gatewayAmountMinor: bigint | null;
  platformStatus: string | null;
  gatewayStatus: string | null;
  currency: string;
  resolutionStatus: DiscrepancyResolutionStatus;
  resolutionNotes: string | null;
  compensatingJournalEntryId: string | null;
  resolvedByUserId: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    ...row,
    platformAmountMinor: row.platformAmountMinor?.toString() ?? null,
    gatewayAmountMinor: row.gatewayAmountMinor?.toString() ?? null,
  };
}

function formatReconciliation(row: {
  id: string;
  providerName: string;
  currency: string;
  periodStart: Date;
  periodEnd: Date;
  status: ReconciliationStatus;
  totalPlatformCount: number;
  totalGatewayCount: number;
  matchedCount: number;
  discrepancyCount: number;
  platformTotalMinor: bigint;
  gatewayTotalMinor: bigint;
  initiatedByUserId: string;
  resolvedByUserId: string | null;
  summaryNotes: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    ...row,
    platformTotalMinor: row.platformTotalMinor.toString(),
    gatewayTotalMinor: row.gatewayTotalMinor.toString(),
  };
}

export class ReconciliationService {
  async runReconciliation(actor: AdminActor, input: RunReconciliationBody) {
    const periodStart = new Date(input.periodStart);
    const periodEnd = new Date(input.periodEnd);
    if (periodEnd <= periodStart) {
      throw new BadRequestError('periodEnd must be after periodStart');
    }

    const platformPayments = await prisma.paymentTransaction.findMany({
      where: {
        providerName: input.providerName,
        currency: input.currency,
        createdAt: { gte: periodStart, lte: periodEnd },
      },
      orderBy: { createdAt: 'asc' },
    });

    const gatewayByOrderId = new Map(
      input.gatewayTransactions.map((tx) => [tx.providerOrderId, tx]),
    );
    const seenGatewayOrders = new Set<string>();

    const discrepanciesToCreate: Array<{
      paymentTransactionId?: string;
      providerOrderId?: string;
      providerPaymentId?: string;
      discrepancyType: DiscrepancyType;
      platformAmountMinor?: bigint;
      gatewayAmountMinor?: bigint;
      platformStatus?: string;
      gatewayStatus?: string;
      currency: string;
    }> = [];

    let matchedCount = 0;
    let platformTotalMinor = 0n;
    let gatewayTotalMinor = 0n;

    for (const gw of input.gatewayTransactions) {
      if (gw.status === 'captured') {
        gatewayTotalMinor += BigInt(gw.amountMinorUnits);
      }
    }

    for (const p of platformPayments) {
      if (
        p.status === PaymentStatus.CAPTURED ||
        p.status === PaymentStatus.PARTIALLY_REFUNDED ||
        p.status === PaymentStatus.REFUNDED
      ) {
        platformTotalMinor += BigInt(p.amountMinorUnits);
      }

      const gw = gatewayByOrderId.get(p.providerOrderId);
      if (!gw) {
        if (p.status !== PaymentStatus.CREATED) {
          discrepanciesToCreate.push({
            paymentTransactionId: p.id,
            providerOrderId: p.providerOrderId,
            ...(p.providerPaymentId ? { providerPaymentId: p.providerPaymentId } : {}),
            discrepancyType: DiscrepancyType.MISSING_IN_GATEWAY,
            platformAmountMinor: BigInt(p.amountMinorUnits),
            platformStatus: p.status,
            currency: p.currency,
          });
        } else {
          matchedCount += 1;
        }
        continue;
      }

      seenGatewayOrders.add(gw.providerOrderId);

      if (p.currency !== gw.currency) {
        discrepanciesToCreate.push({
          paymentTransactionId: p.id,
          providerOrderId: p.providerOrderId,
          ...(gw.providerPaymentId ? { providerPaymentId: gw.providerPaymentId } : {}),
          discrepancyType: DiscrepancyType.CURRENCY_MISMATCH,
          platformAmountMinor: BigInt(p.amountMinorUnits),
          gatewayAmountMinor: BigInt(gw.amountMinorUnits),
          platformStatus: p.status,
          gatewayStatus: gw.status,
          currency: p.currency,
        });
      } else if (p.amountMinorUnits !== gw.amountMinorUnits) {
        discrepanciesToCreate.push({
          paymentTransactionId: p.id,
          providerOrderId: p.providerOrderId,
          ...(gw.providerPaymentId ? { providerPaymentId: gw.providerPaymentId } : {}),
          discrepancyType: DiscrepancyType.AMOUNT_MISMATCH,
          platformAmountMinor: BigInt(p.amountMinorUnits),
          gatewayAmountMinor: BigInt(gw.amountMinorUnits),
          platformStatus: p.status,
          gatewayStatus: gw.status,
          currency: p.currency,
        });
      } else if (!doesGatewayStatusMatchPlatform(p.status, gw.status)) {
        discrepanciesToCreate.push({
          paymentTransactionId: p.id,
          providerOrderId: p.providerOrderId,
          ...(gw.providerPaymentId ? { providerPaymentId: gw.providerPaymentId } : {}),
          discrepancyType: DiscrepancyType.STATUS_MISMATCH,
          platformAmountMinor: BigInt(p.amountMinorUnits),
          gatewayAmountMinor: BigInt(gw.amountMinorUnits),
          platformStatus: p.status,
          gatewayStatus: gw.status,
          currency: p.currency,
        });
      } else {
        matchedCount += 1;
      }
    }

    for (const gw of input.gatewayTransactions) {
      if (!seenGatewayOrders.has(gw.providerOrderId)) {
        discrepanciesToCreate.push({
          providerOrderId: gw.providerOrderId,
          ...(gw.providerPaymentId ? { providerPaymentId: gw.providerPaymentId } : {}),
          discrepancyType: DiscrepancyType.MISSING_IN_PLATFORM,
          gatewayAmountMinor: BigInt(gw.amountMinorUnits),
          gatewayStatus: gw.status,
          currency: gw.currency,
        });
      }
    }

    const finalStatus =
      discrepanciesToCreate.length === 0
        ? ReconciliationStatus.COMPLETED
        : ReconciliationStatus.DISCREPANCIES_FOUND;

    return prisma.$transaction(async (tx) => {
      const recon = await tx.financialReconciliation.create({
        data: {
          providerName: input.providerName,
          currency: input.currency,
          periodStart,
          periodEnd,
          status: finalStatus,
          totalPlatformCount: platformPayments.length,
          totalGatewayCount: input.gatewayTransactions.length,
          matchedCount,
          discrepancyCount: discrepanciesToCreate.length,
          platformTotalMinor,
          gatewayTotalMinor,
          initiatedByUserId: actor.userId,
          summaryNotes: input.summaryNotes ?? null,
          completedAt: new Date(),
          ...(discrepanciesToCreate.length > 0
            ? {
                discrepancies: {
                  create: discrepanciesToCreate.map((d) => ({
                    paymentTransactionId: d.paymentTransactionId ?? null,
                    providerOrderId: d.providerOrderId ?? null,
                    providerPaymentId: d.providerPaymentId ?? null,
                    discrepancyType: d.discrepancyType,
                    platformAmountMinor: d.platformAmountMinor ?? null,
                    gatewayAmountMinor: d.gatewayAmountMinor ?? null,
                    platformStatus: d.platformStatus ?? null,
                    gatewayStatus: d.gatewayStatus ?? null,
                    currency: d.currency,
                  })),
                },
              }
            : {}),
        },
        include: { discrepancies: true },
      });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'reconciliation.run',
          targetType: 'FinancialReconciliation',
          targetId: recon.id,
          reason:
            input.summaryNotes ??
            `Reconciliation run for ${input.providerName} (${input.currency})`,
          afterState: {
            status: recon.status,
            matchedCount: recon.matchedCount,
            discrepancyCount: recon.discrepancyCount,
          },
          requestId: actor.requestId ?? null,
          ipAddress: actor.ipAddress ?? null,
        },
        tx,
      );

      return {
        ...formatReconciliation(recon),
        discrepancies: recon.discrepancies.map(formatDiscrepancy),
      };
    });
  }

  async listReconciliations(query: z.infer<typeof listReconciliationsQuerySchema>) {
    const where: Prisma.FinancialReconciliationWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.providerName ? { providerName: query.providerName } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.financialReconciliation.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.financialReconciliation.count({ where }),
    ]);

    return { items: rows.map(formatReconciliation), total };
  }

  async getReconciliationById(reconciliationId: string) {
    const recon = await prisma.financialReconciliation.findUnique({
      where: { id: reconciliationId },
      include: {
        discrepancies: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!recon) {
      throw new NotFoundError('Reconciliation run not found', 'RECONCILIATION_NOT_FOUND');
    }

    return {
      ...formatReconciliation(recon),
      discrepancies: recon.discrepancies.map(formatDiscrepancy),
    };
  }

  async resolveDiscrepancy(
    actor: AdminActor,
    discrepancyId: string,
    input: ResolveDiscrepancyBody,
  ) {
    const discrepancy = await prisma.reconciliationDiscrepancy.findUnique({
      where: { id: discrepancyId },
      include: { reconciliation: true },
    });
    if (!discrepancy) {
      throw new NotFoundError('Reconciliation discrepancy not found', 'DISCREPANCY_NOT_FOUND');
    }

    if (
      discrepancy.resolutionStatus === DiscrepancyResolutionStatus.RESOLVED_COMPENSATED ||
      discrepancy.resolutionStatus === DiscrepancyResolutionStatus.RESOLVED_NO_ACTION ||
      discrepancy.resolutionStatus === DiscrepancyResolutionStatus.DISMISSED
    ) {
      throw new ConflictError(
        `Discrepancy is already closed (${discrepancy.resolutionStatus})`,
        'DISCREPANCY_ALREADY_RESOLVED',
      );
    }

    if (
      input.resolutionStatus === DiscrepancyResolutionStatus.RESOLVED_COMPENSATED &&
      !input.compensatingAdjustment
    ) {
      throw new BadRequestError(
        'compensatingAdjustment is required when resolving with RESOLVED_COMPENSATED',
      );
    }

    return prisma.$transaction(async (tx) => {
      let compensatingJournalEntryId: string | null = null;

      if (
        input.resolutionStatus === DiscrepancyResolutionStatus.RESOLVED_COMPENSATED &&
        input.compensatingAdjustment
      ) {
        const adj = input.compensatingAdjustment;
        const [debitAccount, creditAccount] = await Promise.all([
          tx.ledgerAccount.findUnique({ where: { code: adj.debitAccountCode } }),
          tx.ledgerAccount.findUnique({ where: { code: adj.creditAccountCode } }),
        ]);

        if (!debitAccount || !creditAccount) {
          throw new NotFoundError(
            'Both debitAccountCode and creditAccountCode must exist before posting a compensating journal entry',
            'LEDGER_ACCOUNT_NOT_FOUND',
          );
        }

        if (debitAccount.currency !== creditAccount.currency) {
          throw new ConflictError(
            'Compensating journal accounts must share the same currency',
            'LEDGER_CURRENCY_MISMATCH',
          );
        }

        const journal = await ledgerService.postCompensatingJournalEntry(
          {
            referenceType: 'RECONCILIATION_ADJUSTMENT',
            referenceId: discrepancy.id,
            idempotencyKey: `recon-comp:${discrepancy.id}`,
            description: adj.description,
            currency: debitAccount.currency,
            debitAccountId: debitAccount.id,
            debitAccountType: debitAccount.accountType,
            creditAccountId: creditAccount.id,
            creditAccountType: creditAccount.accountType,
            amountMinorUnits: BigInt(adj.amountMinorUnits),
          },
          tx,
        );
        compensatingJournalEntryId = journal.id;
      }

      const isFinalResolution = input.resolutionStatus !== DiscrepancyResolutionStatus.UNDER_REVIEW;

      const updated = await tx.reconciliationDiscrepancy.update({
        where: { id: discrepancy.id },
        data: {
          resolutionStatus: input.resolutionStatus,
          resolutionNotes: input.resolutionNotes,
          ...(compensatingJournalEntryId ? { compensatingJournalEntryId } : {}),
          ...(isFinalResolution ? { resolvedByUserId: actor.userId, resolvedAt: new Date() } : {}),
        },
      });

      const remainingOpen = await tx.reconciliationDiscrepancy.count({
        where: {
          reconciliationId: discrepancy.reconciliationId,
          resolutionStatus: {
            in: [DiscrepancyResolutionStatus.OPEN, DiscrepancyResolutionStatus.UNDER_REVIEW],
          },
        },
      });

      if (remainingOpen === 0) {
        await tx.financialReconciliation.update({
          where: { id: discrepancy.reconciliationId },
          data: {
            status: ReconciliationStatus.RESOLVED,
            resolvedByUserId: actor.userId,
          },
        });
      }

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'reconciliation.discrepancy.resolved',
          targetType: 'ReconciliationDiscrepancy',
          targetId: discrepancy.id,
          reason: input.resolutionNotes,
          beforeState: { resolutionStatus: discrepancy.resolutionStatus },
          afterState: {
            resolutionStatus: updated.resolutionStatus,
            compensatingJournalEntryId,
            remainingOpen,
          },
          requestId: actor.requestId ?? null,
          ipAddress: actor.ipAddress ?? null,
        },
        tx,
      );

      return formatDiscrepancy(updated);
    });
  }
}

export const reconciliationService = new ReconciliationService();
