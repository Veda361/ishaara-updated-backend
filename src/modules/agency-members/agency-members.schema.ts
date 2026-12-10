import { z } from 'zod';

export const membershipIdParamsSchema = z.object({
  agencyId: z.uuid('agencyId must be a valid UUID'),
  membershipId: z.uuid('membershipId must be a valid UUID'),
});

export const agencyDriverParamsSchema = z.object({
  agencyId: z.uuid('agencyId must be a valid UUID'),
  driverProfileId: z.uuid('driverProfileId must be a valid UUID'),
});

export const updateAgencyMembershipSchema = z
  .object({
    role: z.enum(['AGENCY_MANAGER', 'AGENCY_DRIVER']).optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict()
  .refine((val) => val.role !== undefined || val.status !== undefined, {
    error: 'At least one of role or status must be provided',
  });

export const revokeMembershipSchema = z
  .object({
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict()
  .optional();

export const reviewAgencyDriverSchema = z
  .object({
    approvalStatus: z.enum(['VERIFIED', 'REJECTED', 'SUSPENDED']),
    canPublishJourneys: z.boolean().optional(),
    rejectionReason: z.string().trim().min(3).max(500).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      (data.approvalStatus === 'REJECTED' || data.approvalStatus === 'SUSPENDED') &&
      !data.rejectionReason
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['rejectionReason'],
        message: 'rejectionReason is required when rejecting or suspending an agency driver',
      });
    }
  });

export type UpdateAgencyMembershipInput = z.infer<typeof updateAgencyMembershipSchema>;
export type RevokeMembershipInput = z.infer<typeof revokeMembershipSchema>;
export type ReviewAgencyDriverInput = z.infer<typeof reviewAgencyDriverSchema>;
