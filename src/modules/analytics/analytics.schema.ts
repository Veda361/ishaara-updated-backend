import { z } from 'zod';

export function isValidIanaTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const analyticsOverviewQuerySchema = z.object({
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  timezone: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .default('UTC')
    .refine(isValidIanaTimeZone, { error: 'Invalid IANA timezone identifier' }),
  currency: z.string().trim().length(3).toUpperCase().default('INR'),
});

export const analyticsPaginatedReportQuerySchema = analyticsOverviewQuerySchema.extend({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type AnalyticsOverviewQuery = z.infer<typeof analyticsOverviewQuerySchema>;
export type AnalyticsPaginatedReportQuery = z.infer<typeof analyticsPaginatedReportQuerySchema>;
