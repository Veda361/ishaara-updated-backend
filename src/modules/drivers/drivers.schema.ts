import { z } from 'zod';

export const onboardDriverSchema = z
  .object({
    driverCategory: z.enum(['INDIVIDUAL', 'AGENCY']).default('INDIVIDUAL'),
    licenceReference: z.string().trim().min(4).max(64).optional(),
    licenceExpiresAt: z.iso.datetime().optional(),
    profilePhotoObjectKey: z.string().trim().min(5).max(300).nullable().optional(),
  })
  .strict();

export const updateDriverProfileSchema = z
  .object({
    licenceReference: z.string().trim().min(4).max(64).optional(),
    licenceExpiresAt: z.iso.datetime().nullable().optional(),
    profilePhotoObjectKey: z.string().trim().min(5).max(300).nullable().optional(),
    isAvailable: z.boolean().optional(),
  })
  .strict();

export const submitDriverDocumentSchema = z
  .object({
    storageObjectId: z.uuid('storageObjectId must be a valid UUID'),
    documentType: z.enum(['IDENTITY_CARD', 'DRIVING_LICENCE', 'DRIVER_BADGE']),
    documentNumber: z.string().trim().min(4).max(64).optional(),
    expiresAt: z.iso.datetime().optional(),
  })
  .strict();

export type OnboardDriverInput = z.infer<typeof onboardDriverSchema>;
export type UpdateDriverProfileInput = z.infer<typeof updateDriverProfileSchema>;
export type SubmitDriverDocumentInput = z.infer<typeof submitDriverDocumentSchema>;
