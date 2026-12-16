import type { LedgerEntryDirection, SettlementStatus } from '../../generated/prisma/enums.js';

export interface SettlementRecordView {
  id: string;
  agencyId: string | null;
  driverProfileId: string | null;
  ledgerAccountId: string;
  periodStart: Date;
  periodEnd: Date;
  grossAmountMinor: string;
  commissionAmountMinor: string;
  netPayoutMinor: string;
  currency: string;
  status: SettlementStatus;
  settledAt: Date | null;
  createdAt: Date;
}

export interface LedgerTransactionView {
  id: string;
  journalEntryId: string;
  referenceType: string;
  referenceId: string;
  description: string;
  direction: LedgerEntryDirection;
  amountMinorUnits: string;
  currency: string;
  createdAt: Date;
}

export interface SettlementSummaryView {
  payableBalanceMinor: string;
  currency: string;
  grossEarningsMinor?: string;
  commissionMinor?: string;
  netEarningsMinor?: string;
  pendingSettlementsMinor?: string;
  completedSettlementsMinor?: string;
  settlements: SettlementRecordView[];
  transactions?: LedgerTransactionView[];
}
