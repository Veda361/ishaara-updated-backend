import { z } from 'zod';
import { PaymentStatus, RefundStatus, SettlementStatus } from '../../generated/prisma/enums.js';

export const financeDateRangeQuerySchema = z.object({
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
});

export const financePaginatedQuerySchema = financeDateRangeQuerySchema.extend({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const failedPaymentsQuerySchema = financePaginatedQuerySchema.extend({
  providerName: z.string().trim().min(1).max(60).optional(),
  status: z.enum(PaymentStatus).optional(),
});

export const refundMonitorQuerySchema = financePaginatedQuerySchema.extend({
  status: z.enum(RefundStatus).optional(),
});

export const settlementMonitorQuerySchema = financePaginatedQuerySchema.extend({
  status: z.enum(SettlementStatus).optional(),
});
