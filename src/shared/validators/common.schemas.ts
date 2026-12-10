import { z } from 'zod';

export const uuidSchema = z.uuid('Must be a valid UUID');

export const e164PhoneSchema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{6,14}$/, 'Phone number must be in E.164 format (e.g. +919876543210)');

export const coordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type Coordinates = z.infer<typeof coordinatesSchema>;
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
