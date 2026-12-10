import { z } from 'zod';
import { paginationQuerySchema } from '../../shared/validators/common.schemas.js';

export const prepareAgencySettlementSchema = z
  .object({
    periodStart: z.iso.datetime(),
    periodEnd: z.iso.datetime(),
    currency: z
      .string()
      .trim()
      .length(3)
      .transform((v) => v.toUpperCase())
      .default('INR'),
  })
  .strict();

export const settlementListQuerySchema = paginationQuerySchema;

export type PrepareAgencySettlementInput = z.infer<typeof prepareAgencySettlementSchema>;
export type SettlementListQuery = z.infer<typeof settlementListQuerySchema>;
