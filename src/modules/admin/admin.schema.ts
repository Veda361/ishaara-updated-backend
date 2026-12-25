import { z } from 'zod';
import { ALL_PLATFORM_PERMISSIONS } from '../../auth/permissions/platform-permissions.js';
import {
  AccountStatus,
  AgencyOperationalStatus,
  BookingStatus,
  DriverCategory,
  JourneyStatus,
  PaymentStatus,
  PlatformRole,
  RefundStatus,
  SettlementStatus,
  SosIncidentStatus,
  SupportTicketStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';

export const adminPaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().min(1).max(120).optional(),
  status: z.string().trim().min(1).max(60).optional(),
});

export const adminUsersQuerySchema = adminPaginationQuerySchema.extend({
  status: z.enum(AccountStatus).optional(),
});

export const adminDriversQuerySchema = adminPaginationQuerySchema.extend({
  workflowStatus: z.enum(WorkflowVerificationStatus).optional(),
});

export const adminDriverVerificationsQuerySchema = adminPaginationQuerySchema.extend({
  status: z.enum(WorkflowVerificationStatus).optional(),
  driverType: z.enum(DriverCategory).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const adminAgenciesQuerySchema = adminPaginationQuerySchema.extend({
  operationalStatus: z.enum(AgencyOperationalStatus).optional(),
  workflowStatus: z.enum(WorkflowVerificationStatus).optional(),
});

export const adminVehiclesQuerySchema = adminPaginationQuerySchema.extend({
  verificationStatus: z.enum(WorkflowVerificationStatus).optional(),
});

export const adminJourneysQuerySchema = adminPaginationQuerySchema.extend({
  status: z.enum(JourneyStatus).optional(),
});

export const adminBookingsQuerySchema = adminPaginationQuerySchema.extend({
  status: z.enum(BookingStatus).optional(),
});

export const adminPaymentsQuerySchema = adminPaginationQuerySchema.extend({
  status: z.enum(PaymentStatus).optional(),
});

export const adminRefundsQuerySchema = adminPaginationQuerySchema.extend({
  status: z.enum(RefundStatus).optional(),
});

export const adminSettlementsQuerySchema = adminPaginationQuerySchema.extend({
  status: z.enum(SettlementStatus).optional(),
});

export const adminSosQuerySchema = adminPaginationQuerySchema.extend({
  status: z.enum(SosIncidentStatus).optional(),
});

export const adminSupportQuerySchema = adminPaginationQuerySchema.extend({
  status: z.enum(SupportTicketStatus).optional(),
});

export const adminUserIdParamSchema = z.object({ userId: z.uuid() });
export const adminDriverProfileIdParamSchema = z.object({ driverProfileId: z.uuid() });
export const adminAgencyIdParamSchema = z.object({ agencyId: z.uuid() });
export const adminBookingIdParamSchema = z.object({ bookingId: z.uuid() });
export const adminRoleAssignmentIdParamSchema = z.object({ assignmentId: z.uuid() });

export const adminReasonBodySchema = z.object({
  reason: z
    .string()
    .trim()
    .min(10, 'Administrative reason must be at least 10 characters')
    .max(500),
});

export const adminReviewBookingBodySchema = z.object({
  flagSuspicious: z.boolean().default(false),
  notes: z.string().trim().min(10).max(500),
});

export const assignPlatformRoleBodySchema = z.object({
  userId: z.uuid(),
  role: z.enum(PlatformRole),
  permissions: z
    .array(
      z.string().refine((val) => (ALL_PLATFORM_PERMISSIONS as readonly string[]).includes(val), {
        error: 'Unknown platform permission string',
      }),
    )
    .max(30)
    .default([]),
  reason: z.string().trim().min(10).max(500),
  expiresAt: z.iso.datetime().optional(),
});

export type AdminPaginationQuery = z.infer<typeof adminPaginationQuerySchema>;
export type AssignPlatformRoleBody = z.infer<typeof assignPlatformRoleBodySchema>;
