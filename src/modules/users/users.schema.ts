import { z } from 'zod';

export const updateMyProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    image: z.url().max(500).nullable().optional(),
  })
  .strict();

export const sessionIdParamsSchema = z.object({
  sessionId: z.uuid('sessionId must be a valid UUID'),
});

export const accountLifecycleReasonSchema = z
  .object({
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export type UpdateMyProfileInput = z.infer<typeof updateMyProfileSchema>;
export type AccountLifecycleReasonInput = z.infer<typeof accountLifecycleReasonSchema>;
