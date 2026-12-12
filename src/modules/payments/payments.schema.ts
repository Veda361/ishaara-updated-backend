import { z } from 'zod';
import { PaymentStatus } from '../../generated/prisma/enums.js';
import { paginationQuerySchema, uuidSchema } from '../../shared/validators/common.schemas.js';

export const paymentIdParamSchema = z.object({
  paymentId: uuidSchema,
});

export const webhookProviderParamSchema = z.object({
  provider: z.enum(['mock-dev', 'razorpay', 'stripe']),
});

export const createPaymentOrderSchema = z.object({
  bookingId: uuidSchema,
  idempotencyKey: z
    .string()
    .trim()
    .min(8)
    .max(128)
    .regex(/^[a-zA-Z0-9._:-]+$/, 'idempotencyKey contains unsupported characters'),
});

export const verifyPaymentSchema = z.object({
  paymentId: uuidSchema,
  providerOrderId: z.string().trim().min(3).max(160),
  providerPaymentId: z.string().trim().min(3).max(160),
  signature: z.string().trim().min(16).max(512),
});

export const requestRefundSchema = z.object({
  bookingId: uuidSchema,
  reason: z.string().trim().min(3).max(500),
  idempotencyKey: z
    .string()
    .trim()
    .min(8)
    .max(128)
    .regex(/^[a-zA-Z0-9._:-]+$/, 'idempotencyKey contains unsupported characters'),
});

export const listMyPaymentsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PaymentStatus).optional(),
});

export type CreatePaymentOrderBody = z.infer<typeof createPaymentOrderSchema>;
export type VerifyPaymentBody = z.infer<typeof verifyPaymentSchema>;
export type RequestRefundBody = z.infer<typeof requestRefundSchema>;
export type ListMyPaymentsQuery = z.infer<typeof listMyPaymentsQuerySchema>;
