import { z } from 'zod';
import { ALL_QUEUE_NAMES } from '../../jobs/queues/queue-names.js';

export const failedJobsQuerySchema = z.object({
  queueName: z
    .string()
    .trim()
    .refine((val) => (ALL_QUEUE_NAMES as readonly string[]).includes(val), {
      error: 'Unknown queue name',
    })
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const snapshotHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(24),
});
