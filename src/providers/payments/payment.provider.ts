import { ServiceUnavailableError } from '../../shared/errors/app-error.js';

export interface PaymentOrderRequest {
  amountMinorUnits: number;
  currency: string;
  referenceId: string;
  idempotencyKey: string;
  metadata?: Record<string, string>;
}

export interface PaymentOrderResult {
  providerName: string;
  isMock: boolean;
  providerOrderId: string;
  status: 'created' | 'requires_action';
  amountMinorUnits: number;
  currency: string;
}

export interface VerifyPaymentRequest {
  providerOrderId: string;
  providerPaymentId: string;
  signature: string;
  expectedAmountMinorUnits: number;
  expectedCurrency: string;
}

export interface VerifyPaymentResult {
  verified: boolean;
  providerName: string;
  isMock: boolean;
  providerOrderId: string;
  providerPaymentId: string;
  amountMinorUnits: number;
  currency: string;
}

export interface RefundRequest {
  providerPaymentId: string;
  amountMinorUnits: number;
  currency: string;
  idempotencyKey: string;
  reason?: string;
}

export interface RefundResult {
  providerRefundId: string;
  status: 'succeeded' | 'processing';
  amountMinorUnits: number;
  isMock: boolean;
}

export interface ProviderPaymentStatusResult {
  providerOrderId: string;
  providerPaymentId?: string;
  status: 'created' | 'pending' | 'captured' | 'failed';
  amountMinorUnits: number;
  currency: string;
}

export interface ParsedWebhookEvent {
  eventId: string;
  eventType: 'payment.captured' | 'payment.failed' | 'refund.processed';
  providerOrderId?: string;
  providerPaymentId?: string;
  providerRefundId?: string;
  amountMinorUnits?: number;
  currency?: string;
  failureReason?: string;
}

export interface PaymentProvider {
  readonly name: string;
  readonly isMock: boolean;
  createOrder(input: PaymentOrderRequest): Promise<PaymentOrderResult>;
  verifyPayment(input: VerifyPaymentRequest): Promise<VerifyPaymentResult>;
  createRefund(input: RefundRequest): Promise<RefundResult>;
  getPaymentStatus(providerOrderId: string): Promise<ProviderPaymentStatusResult>;
  verifyWebhook(payload: string | Buffer, signature: string): boolean;
  parseWebhookEvent(payload: string | Buffer): ParsedWebhookEvent;
}

export class DisabledPaymentProvider implements PaymentProvider {
  public readonly name = 'disabled';
  public readonly isMock = false;

  private unavailable(): Promise<never> {
    return Promise.reject(
      new ServiceUnavailableError(
        'Payment provider is disabled. Configure PAYMENT_PROVIDER and gateway credentials.',
        [],
        'PAYMENT_UNAVAILABLE',
      ),
    );
  }

  createOrder(): Promise<PaymentOrderResult> {
    return this.unavailable();
  }

  verifyPayment(): Promise<VerifyPaymentResult> {
    return this.unavailable();
  }

  createRefund(): Promise<RefundResult> {
    return this.unavailable();
  }

  getPaymentStatus(): Promise<ProviderPaymentStatusResult> {
    return this.unavailable();
  }

  verifyWebhook(): boolean {
    return false;
  }

  parseWebhookEvent(): ParsedWebhookEvent {
    throw new ServiceUnavailableError('Payment provider is disabled', [], 'PAYMENT_UNAVAILABLE');
  }
}
