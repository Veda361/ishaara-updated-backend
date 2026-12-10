import type { ConversationStatus, MessageDeliveryStatus } from '../../generated/prisma/enums.js';

export interface ConversationSummaryDto {
  id: string;
  bookingId: string;
  journeyId: string;
  passengerUserId: string;
  driverUserId: string;
  status: ConversationStatus;
  lastMessageAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MessageDto {
  id: string;
  conversationId: string;
  senderUserId: string;
  sanitizedBody: string;
  deliveryStatus: MessageDeliveryStatus;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
}
