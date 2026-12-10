export interface PaymentOrderRequest {
  amountMinorUnits: number;
  currency: string;
  referenceId: string;
  metadata?: Record<string, string>;
}

export interface PaymentOrderResult {
  providerOrderId: string;
  status: 'created' | 'requires_action';
}

export interface PaymentProvider {
  readonly name: string;
  createOrder(input: PaymentOrderRequest): Promise<PaymentOrderResult>;
  verifyWebhook(payload: string | Buffer, signature: string): boolean;
}

export class DisabledPaymentProvider implements PaymentProvider {
  public readonly name = 'disabled';

  createOrder(_input: PaymentOrderRequest): Promise<PaymentOrderResult> {
    return Promise.reject(
      new Error('Payment provider is disabled. Configure PAYMENT_PROVIDER and credentials.'),
    );
  }

  verifyWebhook(): boolean {
    return false;
  }
}

