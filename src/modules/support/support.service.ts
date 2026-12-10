import { prisma } from '../../config/database.js';
import { AgencyRole, SupportTicketStatus } from '../../generated/prisma/enums.js';
import { enqueueUserNotificationDispatch } from '../../jobs/producers/phase5-jobs.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAdminAction, recordAuditLog } from '../../shared/utils/audit-log.js';
import { sanitizeMessageContent } from '../messaging/messaging.service.js';
import { assertValidSupportTicketTransition } from './support-state-machine.js';
import type {
  AddInternalNoteBody,
  AddTicketAttachmentBody,
  AddTicketMessageBody,
  AssignSupportTicketBody,
  CreateSupportTicketBody,
  EscalateSupportTicketBody,
  ListSupportTicketsQuery,
  ResolveSupportTicketBody,
  UpdateSupportPriorityBody,
} from './support.schema.js';

export class SupportService {
  private async hasActiveAgencyAccess(
    userId: string,
    agencyId: string,
    allowedRoles: readonly AgencyRole[],
  ): Promise<boolean> {
    const membership = await prisma.agencyMembership.findFirst({
      where: {
        agencyId,
        userId,
        isActive: true,
        role: { in: [...allowedRoles] },
        agency: { isActive: true },
      },
      select: { id: true },
    });
    return membership !== null;
  }

  private async loadAuthorizedTicket(
    actor: { userId: string; isPlatformReviewer: boolean; canAccessStaffOps?: boolean },
    ticketId: string,
  ) {
    const canViewStaffNotes = actor.isPlatformReviewer || Boolean(actor.canAccessStaffOps);
    const ticket = await prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: {
        messages: { orderBy: { createdAt: 'asc' } },
        attachments: { orderBy: { createdAt: 'asc' } },
        internalNotes: canViewStaffNotes ? { orderBy: { createdAt: 'asc' } } : false,
        booking: {
          select: { id: true, status: true, totalAmountMinor: true, currency: true },
        },
        paymentTransaction: {
          select: { id: true, status: true, providerName: true, amountMinorUnits: true },
        },
      },
    });

    if (!ticket) {
      throw new NotFoundError('Support ticket not found', 'SUPPORT_TICKET_NOT_FOUND');
    }

    const isCreator = ticket.createdByUserId === actor.userId;
    const isAgencyAdmin = ticket.agencyId
      ? await this.hasActiveAgencyAccess(actor.userId, ticket.agencyId, [
          AgencyRole.AGENCY_OWNER,
          AgencyRole.AGENCY_MANAGER,
        ])
      : false;

    if (!canViewStaffNotes && !isCreator && !isAgencyAdmin) {
      throw new ForbiddenError(
        'You are not authorized to access this support ticket',
        'SUPPORT_TICKET_ACCESS_DENIED',
      );
    }

    return ticket;
  }

  async createTicket(params: {
    actorUserId: string;
    input: CreateSupportTicketBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    if (params.input.agencyId) {
      const member = await this.hasActiveAgencyAccess(params.actorUserId, params.input.agencyId, [
        AgencyRole.AGENCY_OWNER,
        AgencyRole.AGENCY_MANAGER,
        AgencyRole.AGENCY_DRIVER,
      ]);
      if (!member) {
        throw new ForbiddenError(
          'Cannot create agency-scoped support ticket for an agency you do not belong to',
          'AGENCY_ACCESS_DENIED',
        );
      }
    }

    let resolvedBookingId = params.input.bookingId ?? null;
    if (params.input.paymentTransactionId) {
      const payment = await prisma.paymentTransaction.findUnique({
        where: { id: params.input.paymentTransactionId },
        include: {
          booking: {
            include: {
              journey: { select: { driverProfile: { select: { userId: true } } } },
            },
          },
        },
      });
      if (!payment) {
        throw new NotFoundError('Referenced payment transaction not found', 'PAYMENT_NOT_FOUND');
      }

      const isAuthorized =
        payment.passengerUserId === params.actorUserId ||
        payment.booking.journey.driverProfile.userId === params.actorUserId ||
        (payment.booking.agencyId !== null &&
          (await this.hasActiveAgencyAccess(params.actorUserId, payment.booking.agencyId, [
            AgencyRole.AGENCY_OWNER,
            AgencyRole.AGENCY_MANAGER,
          ])));

      if (!isAuthorized) {
        throw new ForbiddenError(
          'You cannot attach another user payment transaction to a support ticket',
          'PAYMENT_ACCESS_DENIED',
        );
      }

      if (resolvedBookingId && resolvedBookingId !== payment.bookingId) {
        throw new ConflictError(
          'paymentTransactionId does not match bookingId',
          'SUPPORT_CONTEXT_MISMATCH',
        );
      }
      resolvedBookingId = payment.bookingId;
    } else if (resolvedBookingId) {
      const booking = await prisma.booking.findUnique({
        where: { id: resolvedBookingId },
        include: { journey: { select: { driverProfile: { select: { userId: true } } } } },
      });
      if (!booking) {
        throw new NotFoundError('Referenced booking not found', 'BOOKING_NOT_FOUND');
      }
      const isAuthorized =
        booking.passengerUserId === params.actorUserId ||
        booking.journey.driverProfile.userId === params.actorUserId ||
        (booking.agencyId !== null &&
          (await this.hasActiveAgencyAccess(params.actorUserId, booking.agencyId, [
            AgencyRole.AGENCY_OWNER,
            AgencyRole.AGENCY_MANAGER,
          ])));

      if (!isAuthorized) {
        throw new ForbiddenError(
          'You cannot reference another user booking in a support ticket',
          'BOOKING_ACCESS_DENIED',
        );
      }
    }

    const sanitizedSubject = sanitizeMessageContent(params.input.subject);
    const sanitizedDescription = sanitizeMessageContent(params.input.description);

    return prisma.$transaction(async (tx) => {
      const ticket = await tx.supportTicket.create({
        data: {
          createdByUserId: params.actorUserId,
          agencyId: params.input.agencyId ?? null,
          bookingId: resolvedBookingId,
          paymentTransactionId: params.input.paymentTransactionId ?? null,
          category: params.input.category,
          priority: params.input.priority,
          status: SupportTicketStatus.OPEN,
          subject: sanitizedSubject,
          description: sanitizedDescription,
        },
      });

      await tx.supportTicketMessage.create({
        data: {
          ticketId: ticket.id,
          senderUserId: params.actorUserId,
          body: sanitizedDescription,
          isFromStaff: false,
        },
      });

      await recordAuditLog(
        {
          actorId: params.actorUserId,
          agencyId: ticket.agencyId,
          action: 'support.ticket_created',
          entityType: 'SupportTicket',
          entityId: ticket.id,
          metadata: {
            category: ticket.category,
            priority: ticket.priority,
            bookingId: resolvedBookingId,
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return ticket;
    });
  }

  async listMyTickets(actorUserId: string, query: ListSupportTicketsQuery) {
    const where = { createdByUserId: actorUserId };
    const [items, total] = await Promise.all([
      prisma.supportTicket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.supportTicket.count({ where }),
    ]);

    return { items, total };
  }

  async getTicketDetail(
    actor: { userId: string; isPlatformReviewer: boolean; canAccessStaffOps?: boolean },
    ticketId: string,
  ) {
    return this.loadAuthorizedTicket(actor, ticketId);
  }

  async addMessage(params: {
    actor: { userId: string; isPlatformReviewer: boolean; canAccessStaffOps?: boolean };
    ticketId: string;
    input: AddTicketMessageBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const ticket = await this.loadAuthorizedTicket(params.actor, params.ticketId);
    if (ticket.status === SupportTicketStatus.CLOSED) {
      throw new ConflictError('Cannot post messages to a closed ticket', 'TICKET_CLOSED');
    }

    const sanitizedBody = sanitizeMessageContent(params.input.body);
    const isStaff =
      (params.actor.isPlatformReviewer || Boolean(params.actor.canAccessStaffOps)) &&
      ticket.createdByUserId !== params.actor.userId;

    const nextStatus = isStaff
      ? SupportTicketStatus.WAITING_FOR_USER
      : ticket.status === SupportTicketStatus.WAITING_FOR_USER
        ? SupportTicketStatus.IN_PROGRESS
        : ticket.status;

    const msg = await prisma.$transaction(async (tx) => {
      const created = await tx.supportTicketMessage.create({
        data: {
          ticketId: ticket.id,
          senderUserId: params.actor.userId,
          body: sanitizedBody,
          isFromStaff: isStaff,
        },
      });

      if (nextStatus !== ticket.status) {
        assertValidSupportTicketTransition(ticket.status, nextStatus);
        await tx.supportTicket.update({
          where: { id: ticket.id },
          data: { status: nextStatus },
        });
      }

      await recordAuditLog(
        {
          actorId: params.actor.userId,
          agencyId: ticket.agencyId,
          action: 'support.message_added',
          entityType: 'SupportTicket',
          entityId: ticket.id,
          metadata: { isStaff },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return created;
    });

    if (isStaff) {
      await enqueueUserNotificationDispatch({
        userId: ticket.createdByUserId,
        eventType: 'SUPPORT_TICKET_UPDATED',
        title: `Update on support ticket "${ticket.subject}"`,
        body: 'Support staff replied to your ticket.',
        idempotencyKey: `support-msg:${msg.id}`,
        metadata: { ticketId: ticket.id },
        sendEmailIfEnabled: true,
      });
    }

    return msg;
  }

  async addAttachment(params: {
    actor: { userId: string; isPlatformReviewer: boolean };
    ticketId: string;
    input: AddTicketAttachmentBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const ticket = await this.loadAuthorizedTicket(params.actor, params.ticketId);
    if (ticket.status === SupportTicketStatus.CLOSED) {
      throw new ConflictError('Cannot attach files to a closed ticket', 'TICKET_CLOSED');
    }

    if (params.input.storageObjectId) {
      const storageObject = await prisma.storageObject.findUnique({
        where: { id: params.input.storageObjectId },
        select: { ownerUserId: true },
      });
      if (!storageObject) {
        throw new NotFoundError('Storage object not found', 'STORAGE_OBJECT_NOT_FOUND');
      }
      if (storageObject.ownerUserId !== params.actor.userId) {
        throw new ForbiddenError(
          'Cannot attach storage objects belonging to another user',
          'STORAGE_ACCESS_DENIED',
        );
      }
    }

    return prisma.$transaction(async (tx) => {
      const attachment = await tx.supportTicketAttachment.create({
        data: {
          ticketId: ticket.id,
          uploadedByUserId: params.actor.userId,
          storageObjectId: params.input.storageObjectId ?? null,
          fileName: sanitizeMessageContent(params.input.fileName),
          mimeType: params.input.mimeType,
          sizeBytes: params.input.sizeBytes,
        },
      });

      await recordAuditLog(
        {
          actorId: params.actor.userId,
          agencyId: ticket.agencyId,
          action: 'support.attachment_added',
          entityType: 'SupportTicket',
          entityId: ticket.id,
          metadata: { attachmentId: attachment.id, mimeType: attachment.mimeType },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return attachment;
    });
  }

  async addInternalNote(params: {
    actor: { userId: string; isPlatformReviewer: boolean; canAccessStaffOps?: boolean };
    ticketId: string;
    input: AddInternalNoteBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    if (!params.actor.isPlatformReviewer && !params.actor.canAccessStaffOps) {
      throw new ForbiddenError(
        'Only platform support staff may view or add internal notes',
        'STAFF_REQUIRED',
      );
    }

    const ticket = await prisma.supportTicket.findUnique({ where: { id: params.ticketId } });
    if (!ticket) {
      throw new NotFoundError('Support ticket not found', 'SUPPORT_TICKET_NOT_FOUND');
    }

    return prisma.$transaction(async (tx) => {
      const note = await tx.supportInternalNote.create({
        data: {
          ticketId: ticket.id,
          authorUserId: params.actor.userId,
          note: sanitizeMessageContent(params.input.note),
        },
      });

      await recordAuditLog(
        {
          actorId: params.actor.userId,
          agencyId: ticket.agencyId,
          action: 'support.internal_note_added',
          entityType: 'SupportTicket',
          entityId: ticket.id,
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return note;
    });
  }

  async resolveTicket(params: {
    actor: { userId: string; isPlatformReviewer: boolean; canAccessStaffOps?: boolean };
    ticketId: string;
    input: ResolveSupportTicketBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    if (!params.actor.isPlatformReviewer && !params.actor.canAccessStaffOps) {
      throw new ForbiddenError(
        'Only authorized support staff may resolve tickets',
        'SUPPORT_RESOLVE_FORBIDDEN',
      );
    }

    const ticket = await prisma.supportTicket.findUnique({ where: { id: params.ticketId } });
    if (!ticket) {
      throw new NotFoundError('Support ticket not found', 'SUPPORT_TICKET_NOT_FOUND');
    }

    const targetStatus = params.input.closeImmediately
      ? SupportTicketStatus.CLOSED
      : SupportTicketStatus.RESOLVED;

    assertValidSupportTicketTransition(ticket.status, targetStatus);
    const now = new Date();
    const sanitizedSummary = sanitizeMessageContent(params.input.resolutionSummary);

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.supportTicket.update({
        where: { id: ticket.id },
        data: {
          status: targetStatus,
          resolutionSummary: sanitizedSummary,
          resolvedAt: ticket.resolvedAt ?? now,
          ...(params.input.closeImmediately ? { closedAt: now } : {}),
        },
      });

      await recordAuditLog(
        {
          actorId: params.actor.userId,
          agencyId: ticket.agencyId,
          action: params.input.closeImmediately
            ? 'support.ticket_closed'
            : 'support.ticket_resolved',
          entityType: 'SupportTicket',
          entityId: ticket.id,
          metadata: { status: targetStatus },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return row;
    });

    await enqueueUserNotificationDispatch({
      userId: ticket.createdByUserId,
      eventType: 'SUPPORT_TICKET_UPDATED',
      title: `Support ticket ${targetStatus.toLowerCase()}`,
      body: `Your support ticket "${ticket.subject}" is now ${targetStatus}.`,
      idempotencyKey: `support-resolved:${ticket.id}:${targetStatus}`,
      metadata: { ticketId: ticket.id, status: targetStatus },
      sendEmailIfEnabled: true,
    });

    return updated;
  }

  async assignTicket(params: {
    actor: { userId: string; actorRole: string };
    ticketId: string;
    input: AssignSupportTicketBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const [ticket, assignee] = await Promise.all([
      prisma.supportTicket.findUnique({ where: { id: params.ticketId } }),
      prisma.user.findUnique({
        where: { id: params.input.assignedToUserId },
        select: { id: true, isActive: true },
      }),
    ]);

    if (!ticket) {
      throw new NotFoundError('Support ticket not found', 'SUPPORT_TICKET_NOT_FOUND');
    }
    if (!assignee || !assignee.isActive) {
      throw new NotFoundError('Target assignee user not found or inactive', 'USER_NOT_FOUND');
    }

    const nextStatus =
      ticket.status === SupportTicketStatus.OPEN ? SupportTicketStatus.IN_PROGRESS : ticket.status;

    return prisma.$transaction(async (tx) => {
      await tx.supportAssignment.updateMany({
        where: { ticketId: ticket.id, isActive: true },
        data: { isActive: false, unassignedAt: new Date() },
      });

      const assignment = await tx.supportAssignment.create({
        data: {
          ticketId: ticket.id,
          assignedToUserId: assignee.id,
          assignedByUserId: params.actor.userId,
          notes: params.input.notes ?? null,
        },
      });

      const updatedTicket = await tx.supportTicket.update({
        where: { id: ticket.id },
        data: {
          assignedToUserId: assignee.id,
          status: nextStatus,
        },
      });

      await recordAdminAction(
        {
          actorUserId: params.actor.userId,
          actorRole: params.actor.actorRole,
          action: 'support.ticket.assigned',
          targetType: 'SupportTicket',
          targetId: ticket.id,
          reason: params.input.notes ?? `Assigned support ticket to ${assignee.id}`,
          beforeState: { assignedToUserId: ticket.assignedToUserId, status: ticket.status },
          afterState: { assignedToUserId: assignee.id, status: updatedTicket.status },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return { ticket: updatedTicket, assignment };
    });
  }

  async updatePriority(params: {
    actor: { userId: string; actorRole: string };
    ticketId: string;
    input: UpdateSupportPriorityBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const ticket = await prisma.supportTicket.findUnique({ where: { id: params.ticketId } });
    if (!ticket) {
      throw new NotFoundError('Support ticket not found', 'SUPPORT_TICKET_NOT_FOUND');
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.supportTicket.update({
        where: { id: ticket.id },
        data: { priority: params.input.priority },
      });

      await recordAdminAction(
        {
          actorUserId: params.actor.userId,
          actorRole: params.actor.actorRole,
          action: 'support.ticket.priority_updated',
          targetType: 'SupportTicket',
          targetId: ticket.id,
          reason: params.input.reason,
          beforeState: { priority: ticket.priority },
          afterState: { priority: updated.priority },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  }

  async escalateTicket(params: {
    actor: { userId: string; actorRole: string };
    ticketId: string;
    input: EscalateSupportTicketBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const ticket = await prisma.supportTicket.findUnique({ where: { id: params.ticketId } });
    if (!ticket) {
      throw new NotFoundError('Support ticket not found', 'SUPPORT_TICKET_NOT_FOUND');
    }

    const nextStatus =
      ticket.status === SupportTicketStatus.OPEN ? SupportTicketStatus.IN_PROGRESS : ticket.status;

    return prisma.$transaction(async (tx) => {
      const updated = await tx.supportTicket.update({
        where: { id: ticket.id },
        data: { priority: params.input.priority, status: nextStatus },
      });

      await recordAdminAction(
        {
          actorUserId: params.actor.userId,
          actorRole: params.actor.actorRole,
          action: 'support.ticket.escalated',
          targetType: 'SupportTicket',
          targetId: ticket.id,
          reason: params.input.reason,
          beforeState: { priority: ticket.priority, status: ticket.status },
          afterState: { priority: updated.priority, status: updated.status },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  }
}

export const supportService = new SupportService();
