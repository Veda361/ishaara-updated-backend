import { z } from 'zod';
import { coordinatesSchema } from '../../shared/validators/common.schemas.js';

export const placesAutocompleteSchema = z
  .object({
    query: z.string().trim().min(2).max(200),
    sessionToken: z.string().trim().min(6).max(128).optional(),
    locationBias: coordinatesSchema.optional(),
    radiusMeters: z.number().int().min(100).max(100_000).optional(),
    regionCode: z
      .string()
      .trim()
      .length(2)
      .transform((val) => val.toUpperCase())
      .optional(),
  })
  .strict();

export const placeDetailsSchema = z
  .object({
    placeId: z.string().trim().min(2).max(256),
    sessionToken: z.string().trim().min(6).max(128).optional(),
  })
  .strict();

export const geocodeSchema = z
  .object({
    address: z.string().trim().min(2).max(300),
    regionCode: z
      .string()
      .trim()
      .length(2)
      .transform((val) => val.toUpperCase())
      .optional(),
  })
  .strict();

export const reverseGeocodeSchema = coordinatesSchema;

export const routePreviewSchema = z
  .object({
    origin: coordinatesSchema,
    destination: coordinatesSchema,
    waypoints: z.array(coordinatesSchema).max(10).optional(),
  })
  .strict();

export type PlacesAutocompleteBody = z.infer<typeof placesAutocompleteSchema>;
export type PlaceDetailsBody = z.infer<typeof placeDetailsSchema>;
export type GeocodeBody = z.infer<typeof geocodeSchema>;
export type ReverseGeocodeBody = z.infer<typeof reverseGeocodeSchema>;
export type RoutePreviewBody = z.infer<typeof routePreviewSchema>;
