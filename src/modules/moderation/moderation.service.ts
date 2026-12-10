import type { z } from 'zod';
import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  ConversationStatus,
  ModerationCaseStatus,
  ModerationTargetType,
  RatingModerationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAdminAction } from '../../shared/utils/audit-log.js';
import type { AdminActor } from '../admin/admin.service.js';
import type {
  createModerationCaseBodySchema,
  listModerationCasesQuerySchema,
  moderateConversationBodySchema,
  moderateRatingBodySchema,
  moderationPaginationSchema,
  reviewModerationCaseBodySchema,
} from './moderation.schema.js';

export class ModerationService {
  async listModerationCases(query: z.infer<typeof listModerationCasesQuerySchema>) {
    const where: Prisma.ModerationCaseWhereInput = {
      ...(query.targetType ? { targetType: query.targetType } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.moderationCase.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.moderationCase.count({ where }),
    ]);
    return { items, total };
  }

  async listReportedRatings(query: z.infer<typeof moderationPaginationSchema>) {
    const where = { moderationStatus: RatingModerationStatus.REPORTED };
    const [items, total] = await Promise.all([
      prisma.rating.findMany({
        where,
        orderBy: { reportedAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          bookingId: true,
          journeyId: true,
          raterUserId: true,
          rateeUserId: true,
          direction: true,
          score: true,
          reviewText: true,
          moderationStatus: true,
          reportedByUserId: true,
          reportedReason: true,
          reportedAt: true,
        },
      }),
      prisma.rating.count({ where }),
    ]);
    return { items, total };
  }

  async listReportedConversations(query: z.infer<typeof moderationPaginationSchema>) {
    const where = { status: ConversationStatus.REPORTED };
    const [items, total] = await Promise.all([
      prisma.conversation.findMany({
        where,
        orderBy: { reportedAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          bookingId: true,
          journeyId: true,
          passengerUserId: true,
          driverUserId: true,
          status: true,
          reportedByUserId: true,
          reportedReason: true,
          reportedAt: true,
          lastMessageAt: true,
        },
      }),
      prisma.conversation.count({ where }),
    ]);
    return { items, total };
  }

  async listPendingVerificationQueue(query: z.infer<typeof moderationPaginationSchema>) {
    const where = {
      status: {
        in: [WorkflowVerificationStatus.PENDING_REVIEW, WorkflowVerificationStatus.UNDER_REVIEW],
      },
    };
    const [items, total] = await Promise.all([
      prisma.verificationCase.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          ownerType: true,
          driverProfileId: true,
          agencyId: true,
          vehicleId: true,
          status: true,
          submittedByUserId: true,
          reviewerId: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.verificationCase.count({ where }),
    ]);
    return { items, total };
  }

  async createModerationCase(
    actor: AdminActor,
    input: z.infer<typeof createModerationCaseBodySchema>,
  ) {
    return prisma.$transaction(async (tx) => {
      const created = await tx.moderationCase.create({
        data: {
          targetType: input.targetType,
          targetId: input.targetId,
          reportedByUserId: actor.userId,
          reason: input.reason,
        },
      });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'moderation.case.created',
          targetType: 'ModerationCase',
          targetId: created.id,
          reason: input.reason,
          afterState: { targetType: input.targetType, targetId: input.targetId },
          requestId: actor.requestId ?? null,
          ipAddress: actor.ipAddress ?? null,
        },
        tx,
      );

      return created;
    });
  }

  async reviewModerationCase(
    actor: AdminActor,
    caseId: string,
    input: z.infer<typeof reviewModerationCaseBodySchema>,
  ) {
    const existing = await prisma.moderationCase.findUnique({ where: { id: caseId } });
    if (!existing) {
      throw new NotFoundError('Moderation case not found', 'MODERATION_CASE_NOT_FOUND');
    }
    if (
      existing.status === ModerationCaseStatus.ACTION_TAKEN ||
      existing.status === ModerationCaseStatus.DISMISSED
    ) {
      throw new ConflictError('Moderation case is already closed', 'MODERATION_CASE_CLOSED');
    }

    return prisma.$transaction(async (tx) => {
      if (existing.targetType === ModerationTargetType.RATING) {
        if (input.decision === 'HIDE_RATING') {
          await tx.rating.update({
            where: { id: existing.targetId },
            data: { moderationStatus: RatingModerationStatus.HIDDEN },
          });
        } else if (input.decision === 'RESTORE_RATING') {
          await tx.rating.update({
            where: { id: existing.targetId },
            data: { moderationStatus: RatingModerationStatus.PUBLISHED },
          });
        }
      } else if (existing.targetType === ModerationTargetType.CONVERSATION) {
        if (input.decision === 'ARCHIVE_CONVERSATION') {
          await tx.conversation.update({
            where: { id: existing.targetId },
            data: { status: ConversationStatus.ARCHIVED },
          });
        } else if (input.decision === 'RESTORE_CONVERSATION') {
          await tx.conversation.update({
            where: { id: existing.targetId },
            data: { status: ConversationStatus.ACTIVE },
          });
        }
      }

      const closed =
        input.status === ModerationCaseStatus.ACTION_TAKEN ||
        input.status === ModerationCaseStatus.DISMISSED;

      const updated = await tx.moderationCase.update({
        where: { id: existing.id },
        data: {
          status: input.status,
          decision: input.decision,
          resolutionNotes: input.resolutionNotes,
          assignedToUserId: actor.userId,
          ...(closed ? { resolvedByUserId: actor.userId, resolvedAt: new Date() } : {}),
        },
      });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'moderation.case.reviewed',
          targetType: 'ModerationCase',
          targetId: existing.id,
          reason: input.resolutionNotes,
          beforeState: { status: existing.status },
          afterState: { status: updated.status, decision: input.decision },
          requestId: actor.requestId ?? null,
          ipAddress: actor.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  }

  async moderateRating(
    actor: AdminActor,
    ratingId: string,
    input: z.infer<typeof moderateRatingBodySchema>,
  ) {
    const rating = await prisma.rating.findUnique({ where: { id: ratingId } });
    if (!rating) {
      throw new NotFoundError('Rating not found', 'RATING_NOT_FOUND');
    }

    const nextStatus =
      input.action === 'HIDE' ? RatingModerationStatus.HIDDEN : RatingModerationStatus.PUBLISHED;

    return prisma.$transaction(async (tx) => {
      const updated = await tx.rating.update({
        where: { id: rating.id },
        data: { moderationStatus: nextStatus },
      });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'moderation.rating.reviewed',
          targetType: 'Rating',
          targetId: rating.id,
          reason: input.resolutionNotes,
          beforeState: { moderationStatus: rating.moderationStatus },
          afterState: { moderationStatus: updated.moderationStatus },
          requestId: actor.requestId ?? null,
          ipAddress: actor.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  }

  async moderateConversation(
    actor: AdminActor,
    conversationId: string,
    input: z.infer<typeof moderateConversationBodySchema>,
  ) {
    const conv = await prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conv) {
      throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
    }

    const nextStatus =
      input.action === 'ARCHIVE' ? ConversationStatus.ARCHIVED : ConversationStatus.ACTIVE;

    return prisma.$transaction(async (tx) => {
      const updated = await tx.conversation.update({
        where: { id: conv.id },
        data: { status: nextStatus },
      });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'moderation.conversation.reviewed',
          targetType: 'Conversation',
          targetId: conv.id,
          reason: input.resolutionNotes,
          beforeState: { status: conv.status },
          afterState: { status: updated.status },
          requestId: actor.requestId ?? null,
          ipAddress: actor.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  }
}

export const moderationService = new ModerationService();
