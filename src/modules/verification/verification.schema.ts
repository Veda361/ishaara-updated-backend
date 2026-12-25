import { z } from 'zod';

export const presignUploadSchema = z
  .object({
    scope: z.enum(['passengers', 'drivers', 'agencies', 'vehicles']),
    ownerResourceId: z.uuid('ownerResourceId must be a valid UUID').optional(),
    category: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .regex(/^[a-zA-Z0-9_-]+$/, 'category may contain only letters, digits, hyphens, underscores'),
    purpose: z.enum(['PROFILE_PHOTO', 'KYC_DOCUMENT', 'VEHICLE_DOCUMENT']),
    fileName: z.string().trim().min(3).max(255),
    mimeType: z.string().trim().min(3).max(120),
    sizeBytes: z.number().int().positive(),
  })
  .strict();

export const storageObjectIdParamsSchema = z.object({
  storageObjectId: z.uuid('storageObjectId must be a valid UUID'),
});

export const confirmUploadSchema = z
  .object({
    checksumSha256: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/, 'checksumSha256 must be a 64-char hex digest')
      .optional(),
  })
  .strict();

export const verificationCaseIdParamsSchema = z.object({
  caseId: z.uuid('caseId must be a valid UUID'),
});

export const verificationDecisionSchema = z
  .object({
    reason: z.string().trim().min(3).max(500).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

export const verificationReasonRequiredSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

export const verificationResubmissionSchema = verificationReasonRequiredSchema
  .extend({
    documentIds: z.array(z.uuid('documentId must be a valid UUID')).max(20).optional(),
  })
  .strict();

export const listMyDocumentsQuerySchema = z.object({
  scope: z.enum(['passengers', 'drivers', 'agencies', 'vehicles']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type PresignUploadInput = z.infer<typeof presignUploadSchema>;
export type ListMyDocumentsQuery = z.infer<typeof listMyDocumentsQuerySchema>;
export type ConfirmUploadInput = z.infer<typeof confirmUploadSchema>;
export type VerificationDecisionInput = z.infer<typeof verificationDecisionSchema>;
export type VerificationReasonRequiredInput = z.infer<typeof verificationReasonRequiredSchema>;
export type VerificationResubmissionInput = z.infer<typeof verificationResubmissionSchema>;
