import { z } from 'zod';
import { DiscrepancyResolutionStatus, ReconciliationStatus } from '../../generated/prisma/enums.js';

export const gatewayTransactionInputSchema = z.object({
  providerOrderId: z.string().trim().min(3).max(150),
  providerPaymentId: z.string().trim().min(3).max(150).optional(),
  amountMinorUnits: z.number().int().nonnegative(),
  currency: z.string().trim().length(3).toUpperCase(),
  status: z.enum(['created', 'pending', 'captured', 'failed']),
});

export const runReconciliationBodySchema = z.object({
  providerName: z.string().trim().min(2).max(60),
  currency: z.string().trim().length(3).toUpperCase().default('INR'),
  periodStart: z.iso.datetime(),
  periodEnd: z.iso.datetime(),
  gatewayTransactions: z.array(gatewayTransactionInputSchema).max(5000),
  summaryNotes: z.string().trim().max(500).optional(),
});

export const listReconciliationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(ReconciliationStatus).optional(),
  providerName: z.string().trim().min(1).max(60).optional(),
});

export const reconciliationIdParamSchema = z.object({
  reconciliationId: z.uuid(),
});

export const discrepancyIdParamSchema = z.object({
  discrepancyId: z.uuid(),
});

export const resolveDiscrepancyBodySchema = z.object({
  resolutionStatus: z.enum([
    DiscrepancyResolutionStatus.UNDER_REVIEW,
    DiscrepancyResolutionStatus.RESOLVED_COMPENSATED,
    DiscrepancyResolutionStatus.RESOLVED_NO_ACTION,
    DiscrepancyResolutionStatus.DISMISSED,
  ]),
  resolutionNotes: z.string().trim().min(10).max(500),
  compensatingAdjustment: z
    .object({
      debitAccountCode: z.string().trim().min(3).max(120),
      creditAccountCode: z.string().trim().min(3).max(120),
      amountMinorUnits: z.number().int().positive(),
      description: z.string().trim().min(5).max(300),
    })
    .optional(),
});

export type RunReconciliationBody = z.infer<typeof runReconciliationBodySchema>;
export type ResolveDiscrepancyBody = z.infer<typeof resolveDiscrepancyBodySchema>;
