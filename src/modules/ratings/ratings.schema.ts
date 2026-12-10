import { z } from 'zod';
import { paginationQuerySchema, uuidSchema } from '../../shared/validators/common.schemas.js';

export const ratingUserIdParamSchema = z.object({
  userId: uuidSchema,
});

export const ratingBookingIdParamSchema = z.object({
  bookingId: uuidSchema,
});

export const ratingIdParamSchema = z.object({
  ratingId: uuidSchema,
});

export const createRatingSchema = z.object({
  bookingId: uuidSchema,
  score: z.number().int().min(1).max(5),
  reviewText: z.string().trim().min(2).max(1000).optional(),
});

export const reportRatingSchema = z.object({
  reason: z.string().trim().min(5).max(500),
});

export const listRatingsQuerySchema = paginationQuerySchema;

export type CreateRatingBody = z.infer<typeof createRatingSchema>;
export type ReportRatingBody = z.infer<typeof reportRatingSchema>;
export type ListRatingsQuery = z.infer<typeof listRatingsQuerySchema>;
