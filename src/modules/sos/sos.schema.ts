import { z } from 'zod';
import { SosIncidentType } from '../../generated/prisma/enums.js';
import { coordinatesSchema, uuidSchema } from '../../shared/validators/common.schemas.js';

export const sosIncidentIdParamSchema = z.object({
  incidentId: uuidSchema,
});

export const createSosSchema = z.object({
  bookingId: uuidSchema.optional(),
  journeyId: uuidSchema.optional(),
  incidentType: z.enum(SosIncidentType),
  coordinates: coordinatesSchema
    .extend({
      accuracyMeters: z.number().min(0.5).max(10_000).optional(),
    })
    .optional(),
  description: z.string().trim().min(3).max(1000).optional(),
  idempotencyKey: z
    .string()
    .trim()
    .min(8)
    .max(128)
    .regex(/^[a-zA-Z0-9._:-]+$/, 'idempotencyKey contains unsupported characters'),
});

export const sosActionNotesSchema = z.object({
  notes: z.string().trim().min(2).max(500).optional(),
});

export const resolveSosSchema = z.object({
  resolutionNotes: z.string().trim().min(3).max(1000),
  isFalseAlarm: z.boolean().default(false),
});

export const assignSosSchema = z.object({
  assignedToUserId: uuidSchema,
  notes: z.string().trim().min(3).max(500).optional(),
});

export type CreateSosBody = z.infer<typeof createSosSchema>;
export type SosActionNotesBody = z.infer<typeof sosActionNotesSchema>;
export type ResolveSosBody = z.infer<typeof resolveSosSchema>;
export type AssignSosBody = z.infer<typeof assignSosSchema>;
