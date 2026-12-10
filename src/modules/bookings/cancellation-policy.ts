import type { CancelledByRole } from '../../generated/prisma/enums.js';

/**
 * Initial configurable cancellation refund schedule (Phase 4 baseline).
 * Note: Not legal advice; subject to platform terms and regional consumer regulations.
 */
export interface CancellationPolicyConfig {
  earlyWindowHours: number;
  earlyRefundRateBps: number;
  midWindowHours: number;
  midRefundRateBps: number;
  lateRefundRateBps: number;
  providerCancellationRefundRateBps: number;
}

export const DEFAULT_CANCELLATION_POLICY: CancellationPolicyConfig = {
  earlyWindowHours: 24,
  earlyRefundRateBps: 10_000, // 100%
  midWindowHours: 2,
  midRefundRateBps: 5_000, // 50%
  lateRefundRateBps: 0, // 0%
  providerCancellationRefundRateBps: 10_000, // 100%
};

export interface CancellationRefundCalculation {
  eligibleForRefund: boolean;
  refundRateBps: number;
  refundAmountMinor: number;
  policyCode: string;
}

export function calculateCancellationRefund(
  input: {
    cancelledBy: CancelledByRole;
    totalPaidMinor: number;
    departureTime: Date;
    cancelledAt: Date;
  },
  policy: CancellationPolicyConfig = DEFAULT_CANCELLATION_POLICY,
): CancellationRefundCalculation {
  if (input.totalPaidMinor <= 0) {
    return {
      eligibleForRefund: false,
      refundRateBps: 0,
      refundAmountMinor: 0,
      policyCode: 'UNPAID_NO_REFUND_NEEDED',
    };
  }

  if (
    input.cancelledBy === 'DRIVER' ||
    input.cancelledBy === 'AGENCY' ||
    input.cancelledBy === 'SYSTEM'
  ) {
    const refundAmountMinor = Math.round(
      (input.totalPaidMinor * policy.providerCancellationRefundRateBps) / 10_000,
    );
    return {
      eligibleForRefund: refundAmountMinor > 0,
      refundRateBps: policy.providerCancellationRefundRateBps,
      refundAmountMinor,
      policyCode: 'PROVIDER_OR_SYSTEM_CANCELLATION_FULL_REFUND',
    };
  }

  const hoursBeforeDeparture =
    (input.departureTime.getTime() - input.cancelledAt.getTime()) / (60 * 60 * 1000);

  let refundRateBps = policy.lateRefundRateBps;
  let policyCode = 'PASSENGER_LATE_WINDOW_NO_REFUND';

  if (hoursBeforeDeparture >= policy.earlyWindowHours) {
    refundRateBps = policy.earlyRefundRateBps;
    policyCode = 'PASSENGER_EARLY_24H_FULL_REFUND';
  } else if (hoursBeforeDeparture >= policy.midWindowHours) {
    refundRateBps = policy.midRefundRateBps;
    policyCode = 'PASSENGER_MID_WINDOW_50PCT_REFUND';
  }

  const refundAmountMinor = Math.round((input.totalPaidMinor * refundRateBps) / 10_000);

  return {
    eligibleForRefund: refundAmountMinor > 0,
    refundRateBps,
    refundAmountMinor,
    policyCode,
  };
}
