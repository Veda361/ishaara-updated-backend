import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { LedgerAccountType, LedgerEntryDirection } from '../../generated/prisma/enums.js';
import { BadRequestError, ConflictError } from '../../shared/errors/app-error.js';
import type {
  JournalLineInput,
  PaymentSplitBreakdown,
  PostJournalEntryInput,
} from './ledger.types.js';

export function validateJournalBalance(lines: readonly JournalLineInput[]): void {
  if (lines.length < 2) {
    throw new BadRequestError(
      'Double-entry journal requires at least two ledger lines',
      [],
      'INVALID_LEDGER_LINES',
    );
  }

  let totalDebit = 0n;
  let totalCredit = 0n;

  for (const line of lines) {
    if (line.amountMinorUnits <= 0n) {
      throw new BadRequestError(
        'Ledger entry amountMinorUnits must be strictly positive',
        [],
        'INVALID_LEDGER_AMOUNT',
      );
    }

    if (line.direction === LedgerEntryDirection.DEBIT) {
      totalDebit += line.amountMinorUnits;
    } else {
      totalCredit += line.amountMinorUnits;
    }
  }

  if (totalDebit !== totalCredit) {
    throw new ConflictError(
      `Unbalanced ledger journal entry: debits (${totalDebit}) != credits (${totalCredit})`,
      'UNBALANCED_LEDGER_ENTRY',
    );
  }
}

export function computeBalanceDelta(
  accountType: LedgerAccountType,
  direction: LedgerEntryDirection,
  amountMinorUnits: bigint,
): bigint {
  // Asset / clearing accounts increase on DEBIT; liability / revenue accounts increase on CREDIT.
  const isDebitNormal =
    accountType === LedgerAccountType.PLATFORM_CLEARING ||
    accountType === LedgerAccountType.REFUND_RESERVE;

  if (isDebitNormal) {
    return direction === LedgerEntryDirection.DEBIT ? amountMinorUnits : -amountMinorUnits;
  }
  return direction === LedgerEntryDirection.CREDIT ? amountMinorUnits : -amountMinorUnits;
}

export function computePaymentSplit(params: {
  totalAmountMinor: number;
  subtotalMinor: number;
  platformFeeMinor: number;
  isAgency: boolean;
  agencyCommissionBps: number;
}): PaymentSplitBreakdown {
  if (params.subtotalMinor + params.platformFeeMinor !== params.totalAmountMinor) {
    throw new BadRequestError('Payment split totals do not match booking totalAmountMinor');
  }

  const agencyCommissionMinor = params.isAgency
    ? Math.floor((params.subtotalMinor * params.agencyCommissionBps) / 10_000)
    : 0;
  const driverEarningsMinor = params.subtotalMinor - agencyCommissionMinor;

  return {
    totalAmountMinor: params.totalAmountMinor,
    platformRevenueMinor: params.platformFeeMinor,
    agencyCommissionMinor,
    driverEarningsMinor,
  };
}

export class LedgerService {
  async ensureAccount(
    params: {
      code: string;
      name: string;
      accountType: LedgerAccountType;
      currency: string;
      ownerUserId?: string;
      agencyId?: string;
    },
    tx: Prisma.TransactionClient = prisma,
  ) {
    return tx.ledgerAccount.upsert({
      where: { code: params.code },
      create: {
        code: params.code,
        name: params.name,
        accountType: params.accountType,
        currency: params.currency,
        ownerUserId: params.ownerUserId ?? null,
        agencyId: params.agencyId ?? null,
      },
      update: {},
    });
  }

  async postBalancedJournalEntry(
    input: PostJournalEntryInput,
    tx: Prisma.TransactionClient = prisma,
  ) {
    validateJournalBalance(input.lines);

    const existing = await tx.ledgerJournalEntry.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { entries: true },
    });
    if (existing) {
      return existing;
    }

    const journal = await tx.ledgerJournalEntry.create({
      data: {
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        idempotencyKey: input.idempotencyKey,
        description: input.description,
        currency: input.currency,
        entries: {
          create: input.lines.map((line) => ({
            accountId: line.accountId,
            direction: line.direction,
            amountMinorUnits: line.amountMinorUnits,
          })),
        },
      },
      include: { entries: true },
    });

    for (const line of input.lines) {
      const delta = computeBalanceDelta(line.accountType, line.direction, line.amountMinorUnits);
      await tx.ledgerAccount.update({
        where: { id: line.accountId },
        data: {
          balanceMinorUnits: { increment: delta },
        },
      });
    }

    return journal;
  }

  async recordPaymentCaptureJournal(
    params: {
      paymentId: string;
      bookingId: string;
      currency: string;
      driverUserId: string;
      agencyId: string | null;
      split: PaymentSplitBreakdown;
    },
    tx: Prisma.TransactionClient = prisma,
  ) {
    const { paymentId, bookingId, currency, driverUserId, agencyId, split } = params;

    const clearing = await this.ensureAccount(
      {
        code: `PLATFORM_CLEARING:${currency}`,
        name: `Platform Clearing (${currency})`,
        accountType: LedgerAccountType.PLATFORM_CLEARING,
        currency,
      },
      tx,
    );

    const lines: JournalLineInput[] = [
      {
        accountId: clearing.id,
        accountType: LedgerAccountType.PLATFORM_CLEARING,
        direction: LedgerEntryDirection.DEBIT,
        amountMinorUnits: BigInt(split.totalAmountMinor),
      },
    ];

    if (split.platformRevenueMinor > 0) {
      const revenue = await this.ensureAccount(
        {
          code: `PLATFORM_REVENUE:${currency}`,
          name: `Platform Revenue (${currency})`,
          accountType: LedgerAccountType.PLATFORM_REVENUE,
          currency,
        },
        tx,
      );
      lines.push({
        accountId: revenue.id,
        accountType: LedgerAccountType.PLATFORM_REVENUE,
        direction: LedgerEntryDirection.CREDIT,
        amountMinorUnits: BigInt(split.platformRevenueMinor),
      });
    }

    if (agencyId && split.agencyCommissionMinor > 0) {
      const agencyPayable = await this.ensureAccount(
        {
          code: `AGENCY_PAYABLE:${agencyId}:${currency}`,
          name: `Agency Payable (${currency})`,
          accountType: LedgerAccountType.AGENCY_PAYABLE,
          currency,
          agencyId,
        },
        tx,
      );
      lines.push({
        accountId: agencyPayable.id,
        accountType: LedgerAccountType.AGENCY_PAYABLE,
        direction: LedgerEntryDirection.CREDIT,
        amountMinorUnits: BigInt(split.agencyCommissionMinor),
      });
    }

    if (split.driverEarningsMinor > 0) {
      const driverPayable = await this.ensureAccount(
        {
          code: `DRIVER_PAYABLE:${driverUserId}:${currency}`,
          name: `Driver Payable (${currency})`,
          accountType: LedgerAccountType.DRIVER_PAYABLE,
          currency,
          ownerUserId: driverUserId,
        },
        tx,
      );
      lines.push({
        accountId: driverPayable.id,
        accountType: LedgerAccountType.DRIVER_PAYABLE,
        direction: LedgerEntryDirection.CREDIT,
        amountMinorUnits: BigInt(split.driverEarningsMinor),
      });
    }

    return this.postBalancedJournalEntry(
      {
        referenceType: 'PAYMENT_CAPTURE',
        referenceId: paymentId,
        idempotencyKey: `payment-capture:${paymentId}`,
        description: `Payment captured for booking ${bookingId}`,
        currency,
        lines,
      },
      tx,
    );
  }

  async recordRefundJournal(
    params: {
      refundId: string;
      bookingId: string;
      currency: string;
      refundAmountMinor: number;
      originalSplit: PaymentSplitBreakdown;
      driverUserId: string;
      agencyId: string | null;
    },
    tx: Prisma.TransactionClient = prisma,
  ) {
    const {
      refundId,
      bookingId,
      currency,
      refundAmountMinor,
      originalSplit,
      driverUserId,
      agencyId,
    } = params;

    const total = originalSplit.totalAmountMinor;
    const ratio = total > 0 ? refundAmountMinor / total : 0;

    let revRefund = Math.floor(originalSplit.platformRevenueMinor * ratio);
    let agyRefund = agencyId ? Math.floor(originalSplit.agencyCommissionMinor * ratio) : 0;
    let drvRefund = refundAmountMinor - revRefund - agyRefund;

    if (drvRefund < 0) {
      drvRefund = 0;
      agyRefund = Math.min(agyRefund, refundAmountMinor - revRefund);
      revRefund = refundAmountMinor - agyRefund;
    }

    const refundReserve = await this.ensureAccount(
      {
        code: `REFUND_RESERVE:${currency}`,
        name: `Refund Reserve (${currency})`,
        accountType: LedgerAccountType.REFUND_RESERVE,
        currency,
      },
      tx,
    );

    const lines: JournalLineInput[] = [
      {
        accountId: refundReserve.id,
        accountType: LedgerAccountType.REFUND_RESERVE,
        direction: LedgerEntryDirection.CREDIT,
        amountMinorUnits: BigInt(refundAmountMinor),
      },
    ];

    if (revRefund > 0) {
      const revenue = await this.ensureAccount(
        {
          code: `PLATFORM_REVENUE:${currency}`,
          name: `Platform Revenue (${currency})`,
          accountType: LedgerAccountType.PLATFORM_REVENUE,
          currency,
        },
        tx,
      );
      lines.push({
        accountId: revenue.id,
        accountType: LedgerAccountType.PLATFORM_REVENUE,
        direction: LedgerEntryDirection.DEBIT,
        amountMinorUnits: BigInt(revRefund),
      });
    }

    if (agencyId && agyRefund > 0) {
      const agencyPayable = await this.ensureAccount(
        {
          code: `AGENCY_PAYABLE:${agencyId}:${currency}`,
          name: `Agency Payable (${currency})`,
          accountType: LedgerAccountType.AGENCY_PAYABLE,
          currency,
          agencyId,
        },
        tx,
      );
      lines.push({
        accountId: agencyPayable.id,
        accountType: LedgerAccountType.AGENCY_PAYABLE,
        direction: LedgerEntryDirection.DEBIT,
        amountMinorUnits: BigInt(agyRefund),
      });
    }

    if (drvRefund > 0) {
      const driverPayable = await this.ensureAccount(
        {
          code: `DRIVER_PAYABLE:${driverUserId}:${currency}`,
          name: `Driver Payable (${currency})`,
          accountType: LedgerAccountType.DRIVER_PAYABLE,
          currency,
          ownerUserId: driverUserId,
        },
        tx,
      );
      lines.push({
        accountId: driverPayable.id,
        accountType: LedgerAccountType.DRIVER_PAYABLE,
        direction: LedgerEntryDirection.DEBIT,
        amountMinorUnits: BigInt(drvRefund),
      });
    }

    return this.postBalancedJournalEntry(
      {
        referenceType: 'PAYMENT_REFUND',
        referenceId: refundId,
        idempotencyKey: `payment-refund:${refundId}`,
        description: `Refund processed for booking ${bookingId}`,
        currency,
        lines,
      },
      tx,
    );
  }

  /**
   * Append-only compensating journal entry for reconciliation or manual audit adjustments.
   * Existing LedgerJournalEntry and LedgerEntry records are strictly immutable.
   */
  async postCompensatingJournalEntry(
    params: {
      referenceType: 'RECONCILIATION_ADJUSTMENT' | 'COMPENSATING_ADJUSTMENT';
      referenceId: string;
      idempotencyKey: string;
      description: string;
      currency: string;
      debitAccountId: string;
      debitAccountType: LedgerAccountType;
      creditAccountId: string;
      creditAccountType: LedgerAccountType;
      amountMinorUnits: bigint;
    },
    tx: Prisma.TransactionClient = prisma,
  ) {
    if (params.debitAccountId === params.creditAccountId) {
      throw new BadRequestError(
        'Compensating journal debit and credit accounts must be distinct',
        [],
        'INVALID_COMPENSATING_ACCOUNTS',
      );
    }

    return this.postBalancedJournalEntry(
      {
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        idempotencyKey: params.idempotencyKey,
        description: params.description,
        currency: params.currency,
        lines: [
          {
            accountId: params.debitAccountId,
            accountType: params.debitAccountType,
            direction: LedgerEntryDirection.DEBIT,
            amountMinorUnits: params.amountMinorUnits,
          },
          {
            accountId: params.creditAccountId,
            accountType: params.creditAccountType,
            direction: LedgerEntryDirection.CREDIT,
            amountMinorUnits: params.amountMinorUnits,
          },
        ],
      },
      tx,
    );
  }
}

export const ledgerService = new LedgerService();
