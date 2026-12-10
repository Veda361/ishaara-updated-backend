import { prisma } from '../../config/database.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  BookingStatus,
  ConversationStatus,
  MessageDeliveryStatus,
} from '../../generated/prisma/enums.js';
import { enqueueUserNotificationDispatch } from '../../jobs/producers/phase5-jobs.js';
import { phase5RealtimePublisher } from '../../realtime/publishers/phase5-events.publisher.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/app-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import type {
  ListMessagesQuery,
  ReportConversationBody,
  SendMessageBody,
} from './messaging.schema.js';
import type { ConversationSummaryDto, MessageDto } from './messaging.types.js';

const ELIGIBLE_MESSAGING_BOOKING_STATUSES: readonly BookingStatus[] = [
  BookingStatus.ACCEPTED,
  BookingStatus.CONFIRMED,
  BookingStatus.COMPLETED,
];

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const SENSITIVE_PATTERN =
  /(?:Bearer\s+[A-Za-z0-9\-._~+/]+=*|rzp_(?:live|test)_[A-Za-z0-9]+|sk_(?:live|test)_[A-Za-z0-9]+|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/i;

function hasUnsafeControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0 && code <= 8) ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127
    ) {
      return true;
    }
  }
  return false;
}

export function sanitizeMessageContent(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    throw new BadRequestError('Message body cannot be empty', [], 'EMPTY_MESSAGE');
  }
  if (hasUnsafeControlChars(normalized)) {
    throw new BadRequestError(
      'Message contains unsupported control characters',
      [],
      'INVALID_MESSAGE_CHARACTERS',
    );
  }
  if (/<script\b|javascript:/i.test(normalized)) {
    throw new BadRequestError(
      'Script content is not permitted in messages',
      [],
      'UNSAFE_MESSAGE_CONTENT',
    );
  }
  if (SENSITIVE_PATTERN.test(normalized)) {
    throw new BadRequestError(
      'Authentication tokens or payment secrets must not be sent in chat messages',
      [],
      'SENSITIVE_DATA_NOT_ALLOWED',
    );
  }

  return normalized.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

function formatConversation(record: {
  id: string;
  bookingId: string;
  journeyId: string;
  passengerUserId: string;
  driverUserId: string;
  status: ConversationStatus;
  lastMessageAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): ConversationSummaryDto {
  return {
    id: record.id,
    bookingId: record.bookingId,
    journeyId: record.journeyId,
    passengerUserId: record.passengerUserId,
    driverUserId: record.driverUserId,
    status: record.status,
    lastMessageAt: record.lastMessageAt ? record.lastMessageAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function formatMessage(record: {
  id: string;
  conversationId: string;
  senderUserId: string;
  sanitizedBody: string;
  deliveryStatus: MessageDeliveryStatus;
  deliveredAt: Date | null;
  readAt: Date | null;
  createdAt: Date;
}): MessageDto {
  return {
    id: record.id,
    conversationId: record.conversationId,
    senderUserId: record.senderUserId,
    sanitizedBody: record.sanitizedBody,
    deliveryStatus: record.deliveryStatus,
    deliveredAt: record.deliveredAt ? record.deliveredAt.toISOString() : null,
    readAt: record.readAt ? record.readAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
  };
}

export class MessagingService {
  private async loadAuthorizedParticipantConversation(actorUserId: string, conversationId: string) {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        participants: {
          select: { userId: true, roleLabel: true },
        },
      },
    });

    if (!conversation) {
      throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
    }

    // Strict participant-only access: agency owners/managers are NOT automatically granted access.
    const isParticipant = conversation.participants.some((p) => p.userId === actorUserId);
    if (!isParticipant) {
      throw new ForbiddenError(
        'Only eligible booking conversation participants may access this conversation',
        'MESSAGING_ACCESS_DENIED',
      );
    }

    return conversation;
  }

  async createOrGetConversation(params: {
    actorUserId: string;
    bookingId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<ConversationSummaryDto> {
    const booking = await prisma.booking.findUnique({
      where: { id: params.bookingId },
      include: {
        journey: {
          select: {
            id: true,
            driverProfile: { select: { userId: true } },
          },
        },
      },
    });

    if (!booking) {
      throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
    }

    const driverUserId = booking.journey.driverProfile.userId;
    if (params.actorUserId !== booking.passengerUserId && params.actorUserId !== driverUserId) {
      throw new ForbiddenError(
        'Only the booking passenger or journey driver may open this conversation',
        'MESSAGING_ACCESS_DENIED',
      );
    }

    if (!ELIGIBLE_MESSAGING_BOOKING_STATUSES.includes(booking.status)) {
      throw new ConflictError(
        `Messaging is available only after booking acceptance (status: ${booking.status})`,
        'BOOKING_NOT_ELIGIBLE_FOR_MESSAGING',
      );
    }

    const existing = await prisma.conversation.findUnique({
      where: { bookingId: booking.id },
    });
    if (existing) {
      return formatConversation(existing);
    }

    try {
      const created = await prisma.$transaction(async (tx) => {
        const conversation = await tx.conversation.create({
          data: {
            bookingId: booking.id,
            journeyId: booking.journey.id,
            passengerUserId: booking.passengerUserId,
            driverUserId,
            status: ConversationStatus.ACTIVE,
            participants: {
              create: [
                { userId: booking.passengerUserId, roleLabel: 'PASSENGER' },
                { userId: driverUserId, roleLabel: 'DRIVER' },
              ],
            },
          },
        });

        await recordAuditLog(
          {
            actorId: params.actorUserId,
            action: 'messaging.conversation_created',
            entityType: 'Conversation',
            entityId: conversation.id,
            metadata: { bookingId: booking.id, journeyId: booking.journey.id },
            requestId: params.requestId ?? null,
            ipAddress: params.ipAddress ?? null,
          },
          tx,
        );

        return conversation;
      });

      return formatConversation(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const replay = await prisma.conversation.findUniqueOrThrow({
          where: { bookingId: booking.id },
        });
        return formatConversation(replay);
      }
      throw error;
    }
  }

  async listMyConversations(actorUserId: string): Promise<ConversationSummaryDto[]> {
    const conversations = await prisma.conversation.findMany({
      where: {
        participants: {
          some: { userId: actorUserId },
        },
      },
      orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
      take: 50,
    });

    return conversations.map(formatConversation);
  }

  async sendMessage(params: {
    actorUserId: string;
    conversationId: string;
    input: SendMessageBody;
    requestId?: string;
  }): Promise<{ message: MessageDto; idempotentReplay: boolean }> {
    const conversation = await this.loadAuthorizedParticipantConversation(
      params.actorUserId,
      params.conversationId,
    );

    if (conversation.status === ConversationStatus.ARCHIVED) {
      throw new ConflictError('Conversation is archived', 'CONVERSATION_ARCHIVED');
    }

    const existingIdempotent = await prisma.message.findUnique({
      where: { idempotencyKey: params.input.idempotencyKey },
    });
    if (existingIdempotent) {
      if (existingIdempotent.senderUserId !== params.actorUserId) {
        throw new ConflictError(
          'Idempotency key belongs to another sender',
          'IDEMPOTENCY_KEY_CONFLICT',
        );
      }
      return { message: formatMessage(existingIdempotent), idempotentReplay: true };
    }

    const sanitizedBody = sanitizeMessageContent(params.input.body);
    const now = new Date();
    const recipientUserId =
      conversation.passengerUserId === params.actorUserId
        ? conversation.driverUserId
        : conversation.passengerUserId;

    const created = await prisma.$transaction(async (tx) => {
      const msg = await tx.message.create({
        data: {
          conversationId: conversation.id,
          senderUserId: params.actorUserId,
          body: sanitizedBody,
          sanitizedBody,
          deliveryStatus: MessageDeliveryStatus.SENT,
          idempotencyKey: params.input.idempotencyKey,
        },
      });

      await tx.messageReceipt.create({
        data: {
          messageId: msg.id,
          userId: recipientUserId,
        },
      });

      await tx.conversation.update({
        where: { id: conversation.id },
        data: { lastMessageAt: now },
      });

      return msg;
    });

    phase5RealtimePublisher.emitMessageCreated({
      conversationId: conversation.id,
      bookingId: conversation.bookingId,
      messageId: created.id,
      senderUserId: params.actorUserId,
      recipientUserId,
      sanitizedBody: created.sanitizedBody,
      createdAt: created.createdAt.toISOString(),
      ...(params.requestId ? { correlationId: params.requestId } : {}),
    });

    await enqueueUserNotificationDispatch({
      userId: recipientUserId,
      eventType: 'NEW_MESSAGE',
      title: 'New message on your booking',
      body: 'You received a new chat message regarding your trip.',
      idempotencyKey: `new-message:${created.id}`,
      metadata: {
        conversationId: conversation.id,
        bookingId: conversation.bookingId,
      },
    });

    return { message: formatMessage(created), idempotentReplay: false };
  }

  async listMessages(
    actorUserId: string,
    conversationId: string,
    query: ListMessagesQuery,
  ): Promise<{ items: MessageDto[]; total: number }> {
    const conversation = await this.loadAuthorizedParticipantConversation(
      actorUserId,
      conversationId,
    );

    const where = {
      conversationId: conversation.id,
      deletedAt: null,
    };

    const [items, total] = await Promise.all([
      prisma.message.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.message.count({ where }),
    ]);

    // Transition SENT messages from the other user to DELIVERED cleanly
    const undeliveredFromPeer = items.filter(
      (m) => m.senderUserId !== actorUserId && m.deliveryStatus === MessageDeliveryStatus.SENT,
    );
    if (undeliveredFromPeer.length > 0) {
      const now = new Date();
      const ids = undeliveredFromPeer.map((m) => m.id);
      await prisma.$transaction([
        prisma.message.updateMany({
          where: { id: { in: ids }, deliveryStatus: MessageDeliveryStatus.SENT },
          data: { deliveryStatus: MessageDeliveryStatus.DELIVERED, deliveredAt: now },
        }),
        prisma.messageReceipt.updateMany({
          where: { messageId: { in: ids }, userId: actorUserId, deliveredAt: null },
          data: { deliveredAt: now },
        }),
      ]);

      for (const m of undeliveredFromPeer) {
        m.deliveryStatus = MessageDeliveryStatus.DELIVERED;
        m.deliveredAt = now;
        phase5RealtimePublisher.emitMessageDelivered({
          conversationId: conversation.id,
          messageId: m.id,
          senderUserId: m.senderUserId,
          deliveredAt: now.toISOString(),
        });
      }
    }

    return {
      items: items.map(formatMessage),
      total,
    };
  }

  async markConversationRead(params: {
    actorUserId: string;
    conversationId: string;
    requestId?: string;
  }): Promise<{ updatedCount: number; readAt: string }> {
    const conversation = await this.loadAuthorizedParticipantConversation(
      params.actorUserId,
      params.conversationId,
    );

    const now = new Date();
    const otherUserId =
      conversation.passengerUserId === params.actorUserId
        ? conversation.driverUserId
        : conversation.passengerUserId;

    const updatedCount = await prisma.$transaction(async (tx) => {
      const updated = await tx.message.updateMany({
        where: {
          conversationId: conversation.id,
          senderUserId: otherUserId,
          deletedAt: null,
          readAt: null,
        },
        data: {
          deliveryStatus: MessageDeliveryStatus.READ,
          deliveredAt: now,
          readAt: now,
        },
      });

      await tx.messageReceipt.updateMany({
        where: {
          userId: params.actorUserId,
          readAt: null,
          message: { conversationId: conversation.id },
        },
        data: {
          deliveredAt: now,
          readAt: now,
        },
      });

      await tx.conversationParticipant.update({
        where: {
          conversationId_userId: {
            conversationId: conversation.id,
            userId: params.actorUserId,
          },
        },
        data: { lastReadAt: now },
      });

      return updated.count;
    });

    if (updatedCount > 0) {
      phase5RealtimePublisher.emitMessageRead({
        conversationId: conversation.id,
        readerUserId: params.actorUserId,
        otherUserId,
        readAt: now.toISOString(),
        updatedCount,
        ...(params.requestId ? { correlationId: params.requestId } : {}),
      });
    }

    return { updatedCount, readAt: now.toISOString() };
  }

  async reportConversation(params: {
    actorUserId: string;
    conversationId: string;
    input: ReportConversationBody;
    requestId?: string;
    ipAddress?: string;
  }): Promise<ConversationSummaryDto> {
    await this.loadAuthorizedParticipantConversation(params.actorUserId, params.conversationId);

    const now = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.update({
        where: { id: params.conversationId },
        data: {
          status: ConversationStatus.REPORTED,
          reportedByUserId: params.actorUserId,
          reportedReason: params.input.reason,
          reportedAt: now,
        },
      });

      await recordAuditLog(
        {
          actorId: params.actorUserId,
          action: 'messaging.conversation_reported',
          entityType: 'Conversation',
          entityId: conv.id,
          metadata: { reason: params.input.reason },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return conv;
    });

    return formatConversation(updated);
  }

  async softDeleteOwnMessage(params: {
    actorUserId: string;
    conversationId: string;
    messageId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<{ deleted: true }> {
    await this.loadAuthorizedParticipantConversation(params.actorUserId, params.conversationId);

    const message = await prisma.message.findFirst({
      where: {
        id: params.messageId,
        conversationId: params.conversationId,
        deletedAt: null,
      },
    });

    if (!message) {
      throw new NotFoundError('Message not found', 'MESSAGE_NOT_FOUND');
    }

    if (message.senderUserId !== params.actorUserId) {
      throw new ForbiddenError(
        'Only the message sender may delete this message',
        'MESSAGE_DELETE_DENIED',
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.message.update({
        where: { id: message.id },
        data: { deletedAt: new Date() },
      });

      await recordAuditLog(
        {
          actorId: params.actorUserId,
          action: 'messaging.message_soft_deleted',
          entityType: 'Message',
          entityId: message.id,
          metadata: { conversationId: params.conversationId },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );
    });

    return { deleted: true };
  }
}

export const messagingService = new MessagingService();
