import { z } from 'zod';
import {
  coordinatesSchema,
  paginationQuerySchema,
} from '../../shared/validators/common.schemas.js';

export const searchJourneysSchema = z
  .object({
    pickup: coordinatesSchema,
    destination: coordinatesSchema,
    departureTime: z.iso.datetime(),
    departureWindowMinutes: z.number().int().min(15).max(720).default(120),
    passengerCount: z.number().int().min(1).max(20).default(1),
    maxPickupDetourMeters: z.number().int().min(100).max(25_000).default(3_000),
    maxDestinationDetourMeters: z.number().int().min(100).max(25_000).default(3_000),
    vehicleCategories: z
      .array(z.enum(['HATCHBACK', 'SEDAN', 'SUV', 'MUV', 'MINIBUS', 'BUS']))
      .max(6)
      .optional(),
    maxFarePerSeatMinor: z.number().int().min(0).max(10_000_000).optional(),
    page: paginationQuerySchema.shape.page,
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export type SearchJourneysInput = z.infer<typeof searchJourneysSchema>;
