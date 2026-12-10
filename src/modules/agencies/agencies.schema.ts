import { z } from 'zod';
import { e164PhoneSchema } from '../../shared/validators/common.schemas.js';

export const createAgencySchema = z
  .object({
    name: z.string().trim().min(2).max(150),
    legalName: z.string().trim().min(2).max(200).optional(),
    displayName: z.string().trim().min(2).max(150).optional(),
    contactEmail: z.email().optional(),
    contactPhone: e164PhoneSchema.optional(),
    addressLine1: z.string().trim().min(3).max(250).optional(),
    city: z.string().trim().min(2).max(100).optional(),
    state: z.string().trim().min(2).max(100).optional(),
    postalCode: z.string().trim().min(3).max(20).optional(),
    country: z.string().trim().length(2).default('IN'),
    registrationNumber: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export const updateAgencySchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    legalName: z.string().trim().min(2).max(200).nullable().optional(),
    displayName: z.string().trim().min(2).max(150).nullable().optional(),
    contactEmail: z.email().nullable().optional(),
    contactPhone: e164PhoneSchema.nullable().optional(),
    addressLine1: z.string().trim().min(3).max(250).nullable().optional(),
    city: z.string().trim().min(2).max(100).nullable().optional(),
    state: z.string().trim().min(2).max(100).nullable().optional(),
    postalCode: z.string().trim().min(3).max(20).nullable().optional(),
    registrationNumber: z.string().trim().min(3).max(80).nullable().optional(),
  })
  .strict();

export const agencyIdParamsSchema = z.object({
  agencyId: z.uuid('agencyId must be a valid UUID'),
});

export const submitAgencyDocumentSchema = z
  .object({
    storageObjectId: z.uuid('storageObjectId must be a valid UUID'),
    documentType: z.enum(['BUSINESS_REGISTRATION', 'AGENCY_IDENTITY', 'AUTHORIZED_REP_ID']),
    documentNumber: z.string().trim().min(4).max(80).optional(),
    expiresAt: z.iso.datetime().optional(),
  })
  .strict();

export type CreateAgencyInput = z.infer<typeof createAgencySchema>;
export type UpdateAgencyInput = z.infer<typeof updateAgencySchema>;
export type SubmitAgencyDocumentInput = z.infer<typeof submitAgencyDocumentSchema>;
