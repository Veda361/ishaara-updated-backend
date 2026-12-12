import { z } from 'zod';
import { paginationQuerySchema } from '../../shared/validators/common.schemas.js';

const MAX_VEHICLE_YEAR = new Date().getUTCFullYear() + 1;

export function normalizeRegistrationNumber(raw: string): string {
  return raw.replace(/[\s-]+/g, '').toUpperCase();
}

export const registrationNumberSchema = z
  .string()
  .trim()
  .transform(normalizeRegistrationNumber)
  .refine((val) => /^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{5,15}$/.test(val), {
    error: 'Registration number must be 5-15 alphanumeric characters containing letters and digits',
  });

export const registerVehicleSchema = z
  .object({
    agencyId: z.uuid('agencyId must be a valid UUID').optional(),
    registrationNumber: registrationNumberSchema,
    category: z.enum(['HATCHBACK', 'SEDAN', 'SUV', 'MUV', 'MINIBUS', 'BUS']),
    manufacturer: z.string().trim().min(2).max(80),
    model: z.string().trim().min(1).max(80),
    manufacturingYear: z.number().int().min(1995).max(MAX_VEHICLE_YEAR),
    seatingCapacity: z.number().int().min(1).max(60),
    fuelType: z.enum(['PETROL', 'DIESEL', 'CNG', 'ELECTRIC', 'HYBRID']),
  })
  .strict();

export const updateVehicleSchema = z
  .object({
    category: z.enum(['HATCHBACK', 'SEDAN', 'SUV', 'MUV', 'MINIBUS', 'BUS']).optional(),
    manufacturer: z.string().trim().min(2).max(80).optional(),
    model: z.string().trim().min(1).max(80).optional(),
    manufacturingYear: z.number().int().min(1995).max(MAX_VEHICLE_YEAR).optional(),
    seatingCapacity: z.number().int().min(1).max(60).optional(),
    fuelType: z.enum(['PETROL', 'DIESEL', 'CNG', 'ELECTRIC', 'HYBRID']).optional(),
    operationalStatus: z.enum(['INACTIVE', 'ACTIVE', 'MAINTENANCE']).optional(),
  })
  .strict();

export const vehicleIdParamsSchema = z.object({
  vehicleId: z.uuid('vehicleId must be a valid UUID'),
});

export const assignVehicleDriverSchema = z
  .object({
    driverProfileId: z.uuid('driverProfileId must be a valid UUID'),
  })
  .strict();

export const unassignVehicleDriverSchema = z
  .object({
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .strict();

export const submitVehicleDocumentSchema = z
  .object({
    storageObjectId: z.uuid('storageObjectId must be a valid UUID'),
    documentType: z.enum(['VEHICLE_RC', 'VEHICLE_INSURANCE', 'VEHICLE_PERMIT', 'VEHICLE_FITNESS']),
    documentNumber: z.string().trim().min(4).max(80).optional(),
    expiresAt: z.iso.datetime().optional(),
  })
  .strict();

export const listVehiclesQuerySchema = paginationQuerySchema.extend({
  agencyId: z.uuid('agencyId must be a valid UUID').optional(),
  verificationStatus: z
    .enum([
      'NOT_SUBMITTED',
      'PENDING_REVIEW',
      'UNDER_REVIEW',
      'APPROVED',
      'REJECTED',
      'RESUBMISSION_REQUIRED',
      'SUSPENDED',
    ])
    .optional(),
  operationalStatus: z.enum(['INACTIVE', 'ACTIVE', 'MAINTENANCE']).optional(),
});

export type RegisterVehicleInput = z.infer<typeof registerVehicleSchema>;
export type UpdateVehicleInput = z.infer<typeof updateVehicleSchema>;
export type AssignVehicleDriverInput = z.infer<typeof assignVehicleDriverSchema>;
export type UnassignVehicleDriverInput = z.infer<typeof unassignVehicleDriverSchema>;
export type SubmitVehicleDocumentInput = z.infer<typeof submitVehicleDocumentSchema>;
export type ListVehiclesQuery = z.infer<typeof listVehiclesQuerySchema>;
