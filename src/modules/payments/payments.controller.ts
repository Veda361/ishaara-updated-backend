import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendCreated, sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type {
  CreatePaymentOrderBody,
  ListMyPaymentsQuery,
  RequestRefundBody,
  VerifyPaymentBody,
} from './payments.schema.js';
import { paymentsService } from './payments.service.js';

function requireUserId(req: Request): string {
  if (!req.auth) {
    throw new UnauthorizedError('Authentication required');
  }
  return req.auth.user.id;
}

function getMetadata(req: Request): { ipAddress?: string | null; requestId?: string | null } {
  return {
    ipAddress: req.ip ?? null,
    requestId: req.requestId,
  };
}

export const paymentsController = {
  createOrder: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const body = req.body as CreatePaymentOrderBody;
    const { payment, idempotentReplay } = await paymentsService.createPaymentOrder(
      { userId, metadata: getMetadata(req) },
      body,
    );

    if (idempotentReplay) {
      sendSuccess(res, payment, 'Existing payment order returned');
      return;
    }
    sendCreated(res, payment, 'Payment order created');
  },

  verify: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const body = req.body as VerifyPaymentBody;
    const { payment, idempotentReplay } = await paymentsService.verifyAndCapturePayment(
      { userId, metadata: getMetadata(req) },
      body,
    );
    sendSuccess(
      res,
      payment,
      idempotentReplay
        ? 'Payment already verified and captured'
        : 'Payment verified and booking confirmed',
    );
  },

  webhook: async (req: Request, res: Response): Promise<void> => {
    const providerName = getRequiredParam(req, 'provider');
    const signature = req.header('x-webhook-signature') ?? req.header('x-razorpay-signature');

    const result = await paymentsService.handleWebhook({
      providerName,
      rawBody: req.rawBody,
      rawTextFallback:
        req.body && typeof req.body === 'object' ? JSON.stringify(req.body) : undefined,
      signature: signature ?? undefined,
      metadata: getMetadata(req),
    });

    sendSuccess(
      res,
      result,
      result.duplicate ? 'Duplicate webhook event ignored idempotently' : 'Webhook processed',
    );
  },

  listMine: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const validated = res.locals['validated'] as { query?: ListMyPaymentsQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const { items, total } = await paymentsService.listMyPayments(userId, query);
    sendPaginated(
      res,
      items,
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      'User payment history retrieved',
    );
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const paymentId = getRequiredParam(req, 'paymentId');
    const payment = await paymentsService.getPaymentById(userId, paymentId);
    sendSuccess(res, payment, 'Payment transaction retrieved');
  },

  requestRefund: async (req: Request, res: Response): Promise<void> => {
    const userId = requireUserId(req);
    const body = req.body as RequestRefundBody;
    const { refund, idempotentReplay } = await paymentsService.requestRefund(
      { userId, metadata: getMetadata(req) },
      body,
    );

    if (idempotentReplay) {
      sendSuccess(res, refund, 'Existing refund transaction returned');
      return;
    }
    sendCreated(res, refund, 'Refund processed');
  },
};
