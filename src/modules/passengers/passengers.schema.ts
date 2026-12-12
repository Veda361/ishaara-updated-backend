import { z } from 'zod';
import { e164PhoneSchema } from '../../shared/validators/common.schemas.js';

export const upsertPassengerProfileSchema = z
  .object({
    profilePhotoObjectKey: z.string().trim().min(5).max(300).nullable().optional(),
    emergencyContactName: z.string().trim().min(2).max(120).nullable().optional(),
    emergencyContactPhone: e164PhoneSchema.nullable().optional(),
    preferences: z
      .object({
        preferredLanguage: z.string().trim().min(2).max(10).optional(),
        seatPreference: z.enum(['ANY', 'WINDOW', 'FRONT']).optional(),
        smsAlertsEnabled: z.boolean().optional(),
        campus: z.string().trim().min(2).max(120).optional(),
        studentId: z.string().trim().min(2).max(50).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type UpsertPassengerProfileInput = z.infer<typeof upsertPassengerProfileSchema>;
