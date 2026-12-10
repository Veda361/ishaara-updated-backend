import { z } from 'zod';
import { paginationQuerySchema, uuidSchema } from '../../shared/validators/common.schemas.js';

export const conversationIdParamSchema = z.object({
  conversationId: uuidSchema,
});

export const conversationMessageParamSchema = z.object({
  conversationId: uuidSchema,
  messageId: uuidSchema,
});

export const createConversationSchema = z.object({
  bookingId: uuidSchema,
});

export const sendMessageSchema = z.object({
  body: z.string().trim().min(1).max(1500),
  idempotencyKey: z
    .string()
    .trim()
    .min(8)
    .max(128)
    .regex(/^[a-zA-Z0-9._:-]+$/, 'idempotencyKey contains unsupported characters'),
});

export const listMessagesQuerySchema = paginationQuerySchema;

export const reportConversationSchema = z.object({
  reason: z.string().trim().min(5).max(500),
});

export type CreateConversationBody = z.infer<typeof createConversationSchema>;
export type SendMessageBody = z.infer<typeof sendMessageSchema>;
export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;
export type ReportConversationBody = z.infer<typeof reportConversationSchema>;
