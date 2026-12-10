import { z } from 'zod';
import { uuidSchema } from '../../shared/validators/common.schemas.js';

export const trackingJourneyParamSchema = z.object({
  journeyId: uuidSchema,
});

export const ingestLocationSchema = z
  .object({
    journeyId: uuidSchema,
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracyMeters: z.number().min(0.5).max(2000).optional(),
    speedKmh: z.number().min(0).max(250).optional(),
    heading: z.number().min(0).max(360).optional(),
    recordedAt: z.iso.datetime().optional(),
  })
  .refine((val) => !(val.latitude === 0 && val.longitude === 0), {
    error: 'Coordinates (0, 0) are not valid GPS coordinates',
    path: ['latitude'],
  });

export const trackingLifecycleSchema = z.object({
  action: z.enum([
    'START_TRACKING',
    'START_JOURNEY',
    'MARK_ARRIVED',
    'COMPLETE_JOURNEY',
    'STOP_TRACKING',
  ]),
});

export const trackingHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  sinceMinutes: z.coerce.number().int().min(1).max(10_080).optional(),
});

export type IngestLocationBody = z.infer<typeof ingestLocationSchema>;
export type TrackingLifecycleBody = z.infer<typeof trackingLifecycleSchema>;
export type TrackingHistoryQuery = z.infer<typeof trackingHistoryQuerySchema>;
