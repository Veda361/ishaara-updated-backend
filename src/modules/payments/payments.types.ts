import type { PaymentStatus, RefundStatus } from '../../generated/prisma/enums.js';

export interface PaymentCheckoutConfigDto {
  providerName: string;
  publicKey: string | null;
}

export interface PaymentTransactionDto {
  id: string;
  bookingId: string;
  passengerUserId: string;
  providerName: string;
  providerOrderId: string;
  providerPaymentId: string | null;
  amountMinorUnits: number;
  currency: string;
  status: PaymentStatus;
  isMock: boolean;
  capturedAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
  checkout?: PaymentCheckoutConfigDto;
}

export interface RefundTransactionDto {
  id: string;
  bookingId: string;
  paymentTransactionId: string;
  providerRefundId: string | null;
  amountMinorUnits: number;
  currency: string;
  status: RefundStatus;
  reason: string;
  processedAt: string | null;
  failureReason: string | null;
  createdAt: string;
}

export interface WebhookHandlingResult {
  accepted: boolean;
  duplicate: boolean;
  eventId: string;
  eventType: string;
  status: string;
}
