import { createHmac, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { BadRequestError, ServiceUnavailableError } from '../../shared/errors/app-error.js';
import { verifyHmacSignature } from '../../shared/utils/webhook-signature.js';
import type {
  ParsedWebhookEvent,
  PaymentOrderRequest,
  PaymentOrderResult,
  PaymentProvider,
  ProviderPaymentStatusResult,
  RefundRequest,
  RefundResult,
  VerifyPaymentRequest,
  VerifyPaymentResult,
} from './payment.provider.js';

const mockWebhookPayloadSchema = z.object({
  eventId: z.string().min(3),
  eventType: z.enum(['payment.captured', 'payment.failed', 'refund.processed']),
  providerOrderId: z.string().min(3).optional(),
  providerPaymentId: z.string().min(3).optional(),
  providerRefundId: z.string().min(3).optional(),
  amountMinorUnits: z.number().int().positive().optional(),
  currency: z.string().length(3).optional(),
  failureReason: z.string().optional(),
});

/**
 * Development & test-only payment simulator.
 * Strictly blocked from production environments.
 */
export class MockPaymentProvider implements PaymentProvider {
  public readonly name = 'mock-dev';
  public readonly isMock = true;

  constructor(
    private readonly environment: string,
    private readonly signingSecret: string,
  ) {
    if (environment === 'production') {
      throw new Error('MockPaymentProvider is strictly forbidden in production');
    }
    if (!signingSecret || signingSecret.length < 16) {
      throw new Error('MockPaymentProvider requires a signing secret of at least 16 characters');
    }
  }

  signPaymentPayload(providerOrderId: string, providerPaymentId: string): string {
    return createHmac('sha256', this.signingSecret)
      .update(`${providerOrderId}|${providerPaymentId}`)
      .digest('hex');
  }

  createOrder(input: PaymentOrderRequest): Promise<PaymentOrderResult> {
    if (this.environment === 'production') {
      return Promise.reject(new Error('MockPaymentProvider cannot run in production'));
    }

    return Promise.resolve({
      providerName: this.name,
      isMock: true,
      providerOrderId: `order_mock_${randomUUID()}`,
      status: 'created',
      amountMinorUnits: input.amountMinorUnits,
      currency: input.currency,
    });
  }

  verifyPayment(input: VerifyPaymentRequest): Promise<VerifyPaymentResult> {
    const valid = verifyHmacSignature({
      payload: `${input.providerOrderId}|${input.providerPaymentId}`,
      signature: input.signature,
      secret: this.signingSecret,
    });

    return Promise.resolve({
      verified: valid,
      providerName: this.name,
      isMock: true,
      providerOrderId: input.providerOrderId,
      providerPaymentId: input.providerPaymentId,
      amountMinorUnits: input.expectedAmountMinorUnits,
      currency: input.expectedCurrency,
    });
  }

  createRefund(input: RefundRequest): Promise<RefundResult> {
    return Promise.resolve({
      providerRefundId: `rfnd_mock_${randomUUID()}`,
      status: 'succeeded',
      amountMinorUnits: input.amountMinorUnits,
      isMock: true,
    });
  }

  getPaymentStatus(providerOrderId: string): Promise<ProviderPaymentStatusResult> {
    return Promise.resolve({
      providerOrderId,
      status: 'pending',
      amountMinorUnits: 0,
      currency: 'INR',
    });
  }

  verifyWebhook(payload: string | Buffer, signature: string): boolean {
    return verifyHmacSignature({
      payload,
      signature,
      secret: this.signingSecret,
    });
  }

  parseWebhookEvent(payload: string | Buffer): ParsedWebhookEvent {
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(typeof payload === 'string' ? payload : payload.toString('utf8'));
    } catch {
      throw new BadRequestError('Malformed webhook JSON payload', [], 'INVALID_WEBHOOK_PAYLOAD');
    }

    const parsed = mockWebhookPayloadSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new BadRequestError('Invalid mock webhook payload', [], 'INVALID_WEBHOOK_PAYLOAD');
    }

    return {
      eventId: parsed.data.eventId,
      eventType: parsed.data.eventType,
      ...(parsed.data.providerOrderId ? { providerOrderId: parsed.data.providerOrderId } : {}),
      ...(parsed.data.providerPaymentId
        ? { providerPaymentId: parsed.data.providerPaymentId }
        : {}),
      ...(parsed.data.providerRefundId ? { providerRefundId: parsed.data.providerRefundId } : {}),
      ...(parsed.data.amountMinorUnits !== undefined
        ? { amountMinorUnits: parsed.data.amountMinorUnits }
        : {}),
      ...(parsed.data.currency ? { currency: parsed.data.currency } : {}),
      ...(parsed.data.failureReason ? { failureReason: parsed.data.failureReason } : {}),
    };
  }
}

const razorpayOrderSchema = z.object({
  id: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  status: z.string(),
});

const razorpayRefundSchema = z.object({
  id: z.string(),
  amount: z.number().int(),
  status: z.string(),
});

const razorpayWebhookSchema = z.object({
  event: z.string(),
  payload: z.object({
    payment: z
      .object({
        entity: z.object({
          id: z.string(),
          order_id: z.string().optional(),
          amount: z.number().int(),
          currency: z.string(),
          error_description: z.string().nullable().optional(),
        }),
      })
      .optional(),
    refund: z
      .object({
        entity: z.object({
          id: z.string(),
          payment_id: z.string(),
          amount: z.number().int(),
          currency: z.string().optional(),
        }),
      })
      .optional(),
  }),
});

export class RazorpayPaymentProvider implements PaymentProvider {
  public readonly name = 'razorpay';
  public readonly isMock = false;
  private readonly authHeader: string;

  constructor(
    keyId: string,
    private readonly keySecret: string,
    private readonly webhookSecret: string,
    private readonly timeoutMs = 8_000,
  ) {
    this.authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
  }

  private async requestRazorpay(path: string, init: RequestInit): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    try {
      const headers = new Headers(init.headers);
      headers.set('Content-Type', 'application/json');
      headers.set('Authorization', this.authHeader);
      const response = await fetch(`https://api.razorpay.com/v1${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!response.ok) {
        throw new ServiceUnavailableError(
          `Razorpay API error (HTTP ${response.status})`,
          [],
          'PAYMENT_GATEWAY_ERROR',
        );
      }

      return await response.json();
    } catch (error) {
      clearTimeout(timer);
      if (error instanceof ServiceUnavailableError) {
        throw error;
      }
      throw new ServiceUnavailableError(
        'Payment gateway temporarily unreachable',
        [],
        'PAYMENT_GATEWAY_UNAVAILABLE',
      );
    }
  }

  async createOrder(input: PaymentOrderRequest): Promise<PaymentOrderResult> {
    const raw = await this.requestRazorpay('/orders', {
      method: 'POST',
      body: JSON.stringify({
        amount: input.amountMinorUnits,
        currency: input.currency,
        receipt: input.referenceId.slice(0, 40),
        notes: input.metadata ?? {},
      }),
    });

    const parsed = razorpayOrderSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ServiceUnavailableError(
        'Invalid order response from Razorpay',
        [],
        'PAYMENT_GATEWAY_ERROR',
      );
    }

    return {
      providerName: this.name,
      isMock: false,
      providerOrderId: parsed.data.id,
      status: 'created',
      amountMinorUnits: parsed.data.amount,
      currency: parsed.data.currency,
    };
  }

  verifyPayment(input: VerifyPaymentRequest): Promise<VerifyPaymentResult> {
    const verified = verifyHmacSignature({
      payload: `${input.providerOrderId}|${input.providerPaymentId}`,
      signature: input.signature,
      secret: this.keySecret,
    });

    return Promise.resolve({
      verified,
      providerName: this.name,
      isMock: false,
      providerOrderId: input.providerOrderId,
      providerPaymentId: input.providerPaymentId,
      amountMinorUnits: input.expectedAmountMinorUnits,
      currency: input.expectedCurrency,
    });
  }

  async createRefund(input: RefundRequest): Promise<RefundResult> {
    const raw = await this.requestRazorpay(
      `/payments/${encodeURIComponent(input.providerPaymentId)}/refund`,
      {
        method: 'POST',
        body: JSON.stringify({
          amount: input.amountMinorUnits,
          notes: input.reason ? { reason: input.reason } : {},
        }),
      },
    );

    const parsed = razorpayRefundSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ServiceUnavailableError(
        'Invalid refund response from Razorpay',
        [],
        'PAYMENT_GATEWAY_ERROR',
      );
    }

    return {
      providerRefundId: parsed.data.id,
      status: parsed.data.status === 'processed' ? 'succeeded' : 'processing',
      amountMinorUnits: parsed.data.amount,
      isMock: false,
    };
  }

  async getPaymentStatus(providerOrderId: string): Promise<ProviderPaymentStatusResult> {
    const raw = await this.requestRazorpay(`/orders/${encodeURIComponent(providerOrderId)}`, {
      method: 'GET',
    });

    const parsed = razorpayOrderSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ServiceUnavailableError(
        'Invalid order status response from Razorpay',
        [],
        'PAYMENT_GATEWAY_ERROR',
      );
    }

    if (parsed.data.status === 'paid') {
      const paymentsRaw = await this.requestRazorpay(
        `/orders/${encodeURIComponent(providerOrderId)}/payments`,
        { method: 'GET' },
      );
      const paymentsCollection = z
        .object({
          items: z.array(
            z.object({
              id: z.string().min(1),
              status: z.string(),
              amount: z.number().int().positive(),
              currency: z.string().length(3),
            }),
          ),
        })
        .safeParse(paymentsRaw);

      if (paymentsCollection.success) {
        const capturedItem = paymentsCollection.data.items.find(
          (item) => item.status === 'captured',
        );
        if (capturedItem) {
          return {
            providerOrderId: parsed.data.id,
            providerPaymentId: capturedItem.id,
            status: 'captured',
            amountMinorUnits: capturedItem.amount,
            currency: capturedItem.currency,
          };
        }
      }
    }

    return {
      providerOrderId: parsed.data.id,
      status: parsed.data.status === 'paid' ? 'captured' : 'pending',
      amountMinorUnits: parsed.data.amount,
      currency: parsed.data.currency,
    };
  }

  verifyWebhook(payload: string | Buffer, signature: string): boolean {
    return verifyHmacSignature({
      payload,
      signature,
      secret: this.webhookSecret,
    });
  }

  parseWebhookEvent(payload: string | Buffer): ParsedWebhookEvent {
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(typeof payload === 'string' ? payload : payload.toString('utf8'));
    } catch {
      throw new BadRequestError('Malformed Razorpay webhook JSON', [], 'INVALID_WEBHOOK_PAYLOAD');
    }

    const parsed = razorpayWebhookSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new BadRequestError('Invalid Razorpay webhook payload', [], 'INVALID_WEBHOOK_PAYLOAD');
    }

    const { event, payload: body } = parsed.data;
    if (event === 'payment.captured' && body.payment?.entity) {
      const entity = body.payment.entity;
      return {
        eventId: `${event}:${entity.id}`,
        eventType: 'payment.captured',
        ...(entity.order_id ? { providerOrderId: entity.order_id } : {}),
        providerPaymentId: entity.id,
        amountMinorUnits: entity.amount,
        currency: entity.currency,
      };
    }

    if (event === 'payment.failed' && body.payment?.entity) {
      const entity = body.payment.entity;
      return {
        eventId: `${event}:${entity.id}`,
        eventType: 'payment.failed',
        ...(entity.order_id ? { providerOrderId: entity.order_id } : {}),
        providerPaymentId: entity.id,
        amountMinorUnits: entity.amount,
        currency: entity.currency,
        ...(entity.error_description ? { failureReason: entity.error_description } : {}),
      };
    }

    if (event === 'refund.processed' && body.refund?.entity) {
      const entity = body.refund.entity;
      return {
        eventId: `${event}:${entity.id}`,
        eventType: 'refund.processed',
        providerPaymentId: entity.payment_id,
        providerRefundId: entity.id,
        amountMinorUnits: entity.amount,
        ...(entity.currency ? { currency: entity.currency } : {}),
      };
    }

    throw new BadRequestError(
      `Unsupported Razorpay event "${event}"`,
      [],
      'UNSUPPORTED_WEBHOOK_EVENT',
    );
  }
}
