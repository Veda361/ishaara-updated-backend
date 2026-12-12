import { z } from 'zod';
import {
  coordinatesSchema,
  paginationQuerySchema,
} from '../../shared/validators/common.schemas.js';

export const journeyLocationSchema = z
  .object({
    label: z.string().trim().min(2).max(200),
    latitude: coordinatesSchema.shape.latitude,
    longitude: coordinatesSchema.shape.longitude,
  })
  .strict();

export const createJourneySchema = z
  .object({
    vehicleId: z.uuid('vehicleId must be a valid UUID'),
    agencyId: z.uuid('agencyId must be a valid UUID').optional(),
    origin: journeyLocationSchema,
    destination: journeyLocationSchema,
    departureTime: z.iso.datetime(),
    publishedSeats: z.number().int().min(1).max(60),
    farePerSeatMinor: z.number().int().min(0).max(10_000_000),
    currency: z
      .string()
      .trim()
      .length(3)
      .transform((v) => v.toUpperCase())
      .default('INR'),
    maxDetourMeters: z.number().int().min(0).max(50_000).default(5_000),
    maxDetourSeconds: z.number().int().min(0).max(7_200).default(900),
    pickupFlexibilityMeters: z.number().int().min(0).max(10_000).default(1_000),
    dropoffFlexibilityMeters: z.number().int().min(0).max(10_000).default(1_000),
  })
  .strict();

export const updateJourneySchema = z
  .object({
    origin: journeyLocationSchema.optional(),
    destination: journeyLocationSchema.optional(),
    departureTime: z.iso.datetime().optional(),
    publishedSeats: z.number().int().min(1).max(60).optional(),
    farePerSeatMinor: z.number().int().min(0).max(10_000_000).optional(),
    maxDetourMeters: z.number().int().min(0).max(50_000).optional(),
    maxDetourSeconds: z.number().int().min(0).max(7_200).optional(),
    pickupFlexibilityMeters: z.number().int().min(0).max(10_000).optional(),
    dropoffFlexibilityMeters: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();

export const cancelJourneySchema = z
  .object({
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict()
  .optional();

export const journeyIdParamsSchema = z.object({
  journeyId: z.uuid('journeyId must be a valid UUID'),
});

export const listMyJourneysQuerySchema = paginationQuerySchema.extend({
  status: z
    .enum(['DRAFT', 'PUBLISHED', 'FULL', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED'])
    .optional(),
});

export const listAgencyJourneysQuerySchema = listMyJourneysQuerySchema.extend({
  driverProfileId: z.uuid('driverProfileId must be a valid UUID').optional(),
});

export type CreateJourneyInput = z.infer<typeof createJourneySchema>;
export type UpdateJourneyInput = z.infer<typeof updateJourneySchema>;
export type CancelJourneyInput = z.infer<typeof cancelJourneySchema>;
export type ListMyJourneysQuery = z.infer<typeof listMyJourneysQuerySchema>;
export type ListAgencyJourneysQuery = z.infer<typeof listAgencyJourneysQuerySchema>;
