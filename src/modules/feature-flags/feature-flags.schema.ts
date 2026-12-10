import { z } from 'zod';

export const featureFlagKeyParamSchema = z.object({
  key: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9._:-]+$/i, 'Feature flag key contains invalid characters'),
});

export const upsertFeatureFlagBodySchema = z.object({
  description: z.string().trim().min(5).max(300),
  enabled: z.boolean(),
  rolloutPercentage: z.number().int().min(0).max(100).default(100),
  metadata: z.record(z.string(), z.unknown()).optional(),
  reason: z.string().trim().min(5).max(500),
});

export const criticalLimitsMetadataSchema = z.object({
  maxSeatsPerBooking: z.number().int().min(1).max(20).optional(),
  apiRateLimitPerMinute: z.number().int().min(10).max(10_000).optional(),
  otpRateLimitPer10Min: z.number().int().min(1).max(50).optional(),
  maintenanceMessage: z.string().trim().max(300).optional(),
  emailEnabled: z.boolean().optional(),
  smsEnabled: z.boolean().optional(),
  pushEnabled: z.boolean().optional(),
});

export type UpsertFeatureFlagBody = z.infer<typeof upsertFeatureFlagBodySchema>;
