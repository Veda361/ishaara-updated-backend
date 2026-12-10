import { z } from 'zod';
import { e164PhoneSchema } from '../../shared/validators/common.schemas.js';

export const createInvitationSchema = z
  .object({
    phoneNumber: e164PhoneSchema,
    email: z.email().optional(),
    targetRole: z.enum(['AGENCY_DRIVER', 'AGENCY_MANAGER']).default('AGENCY_DRIVER'),
  })
  .strict();

export const invitationIdParamsSchema = z.object({
  agencyId: z.uuid('agencyId must be a valid UUID'),
  invitationId: z.uuid('invitationId must be a valid UUID'),
});

export const invitationTokenParamsSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
