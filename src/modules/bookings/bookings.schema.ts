import { z } from 'zod';
import { BookingStatus } from '../../generated/prisma/enums.js';
import {
  coordinatesSchema,
  paginationQuerySchema,
  uuidSchema,
} from '../../shared/validators/common.schemas.js';

export const bookingIdParamSchema = z.object({
  bookingId: uuidSchema,
});

export const agencyBookingsParamSchema = z.object({
  agencyId: uuidSchema,
});

export const createBookingSchema = z.object({
  journeyId: uuidSchema,
  seatsRequested: z.number().int().min(1).max(20),
  pickupLabel: z.string().trim().min(2).max(240),
  pickupCoordinates: coordinatesSchema,
  dropoffLabel: z.string().trim().min(2).max(240),
  dropoffCoordinates: coordinatesSchema,
  idempotencyKey: z
    .string()
    .trim()
    .min(8)
    .max(128)
    .regex(/^[a-zA-Z0-9._:-]+$/, 'idempotencyKey contains unsupported characters'),
});

export const listBookingsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(BookingStatus).optional(),
});

export const rejectBookingSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

export const cancelBookingSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

export type CreateBookingBody = z.infer<typeof createBookingSchema>;
export type ListBookingsQuery = z.infer<typeof listBookingsQuerySchema>;
export type RejectBookingBody = z.infer<typeof rejectBookingSchema>;
export type CancelBookingBody = z.infer<typeof cancelBookingSchema>;
