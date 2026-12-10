import { z } from 'zod';
import { ModerationCaseStatus, ModerationTargetType } from '../../generated/prisma/enums.js';

export const moderationPaginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const listModerationCasesQuerySchema = moderationPaginationSchema.extend({
  targetType: z.enum(ModerationTargetType).optional(),
  status: z.enum(ModerationCaseStatus).optional(),
});

export const createModerationCaseBodySchema = z.object({
  targetType: z.enum(ModerationTargetType),
  targetId: z.uuid(),
  reason: z.string().trim().min(5).max(500),
});

export const moderationCaseIdParamSchema = z.object({ caseId: z.uuid() });
export const moderationRatingIdParamSchema = z.object({ ratingId: z.uuid() });
export const moderationConversationIdParamSchema = z.object({ conversationId: z.uuid() });

export const reviewModerationCaseBodySchema = z.object({
  status: z.enum([
    ModerationCaseStatus.IN_REVIEW,
    ModerationCaseStatus.ACTION_TAKEN,
    ModerationCaseStatus.DISMISSED,
  ]),
  decision: z
    .enum([
      'HIDE_RATING',
      'RESTORE_RATING',
      'ARCHIVE_CONVERSATION',
      'RESTORE_CONVERSATION',
      'NO_ACTION',
    ])
    .default('NO_ACTION'),
  resolutionNotes: z.string().trim().min(10).max(500),
});

export const moderateRatingBodySchema = z.object({
  action: z.enum(['HIDE', 'RESTORE_PUBLISHED']),
  resolutionNotes: z.string().trim().min(10).max(500),
});

export const moderateConversationBodySchema = z.object({
  action: z.enum(['ARCHIVE', 'RESTORE_ACTIVE']),
  resolutionNotes: z.string().trim().min(10).max(500),
});
