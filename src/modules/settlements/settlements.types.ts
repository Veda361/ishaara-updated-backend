import type { SettlementStatus } from '../../generated/prisma/enums.js';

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

export interface SettlementSummaryView {
  payableBalanceMinor: string;
  currency: string;
  settlements: SettlementRecordView[];
}
