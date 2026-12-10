import type { LedgerAccountType, LedgerEntryDirection } from '../../generated/prisma/enums.js';

export interface JournalLineInput {
  accountId: string;
  accountType: LedgerAccountType;
  direction: LedgerEntryDirection;
  amountMinorUnits: bigint;
}

export interface PostJournalEntryInput {
  referenceType: string;
  referenceId: string;
  idempotencyKey: string;
  description: string;
  currency: string;
  lines: JournalLineInput[];
}

export interface PaymentSplitBreakdown {
  totalAmountMinor: number;
  platformRevenueMinor: number;
  agencyCommissionMinor: number;
  driverEarningsMinor: number;
}

export interface LedgerAccountView {
  id: string;
  code: string;
  name: string;
  accountType: LedgerAccountType;
  currency: string;
  balanceMinorUnits: string;
}
