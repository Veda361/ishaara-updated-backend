import { z } from 'zod';
import { SupportTicketCategory, SupportTicketPriority } from '../../generated/prisma/enums.js';
import { paginationQuerySchema, uuidSchema } from '../../shared/validators/common.schemas.js';

export const supportTicketIdParamSchema = z.object({
  ticketId: uuidSchema,
});

export const createSupportTicketSchema = z.object({
  category: z.enum(SupportTicketCategory),
  priority: z.enum(SupportTicketPriority).default(SupportTicketPriority.MEDIUM),
  subject: z.string().trim().min(5).max(160),
  description: z.string().trim().min(10).max(3000),
  agencyId: uuidSchema.optional(),
  bookingId: uuidSchema.optional(),
  paymentTransactionId: uuidSchema.optional(),
});

export const addTicketMessageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export const addTicketAttachmentSchema = z.object({
  storageObjectId: uuidSchema.optional(),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(10 * 1024 * 1024),
});

export const resolveSupportTicketSchema = z.object({
  resolutionSummary: z.string().trim().min(5).max(2000),
  closeImmediately: z.boolean().default(false),
});

export const assignSupportTicketSchema = z.object({
  assignedToUserId: uuidSchema,
  notes: z.string().trim().min(3).max(500).optional(),
});

export const updateSupportPrioritySchema = z.object({
  priority: z.enum(SupportTicketPriority),
  reason: z.string().trim().min(5).max(500),
});

export const escalateSupportTicketSchema = z.object({
  reason: z.string().trim().min(5).max(500),
  priority: z.enum(SupportTicketPriority).default(SupportTicketPriority.URGENT),
});

export const addInternalNoteSchema = z.object({
  note: z.string().trim().min(3).max(2000),
});

export const listSupportTicketsQuerySchema = paginationQuerySchema;

export type CreateSupportTicketBody = z.infer<typeof createSupportTicketSchema>;
export type AddTicketMessageBody = z.infer<typeof addTicketMessageSchema>;
export type AddTicketAttachmentBody = z.infer<typeof addTicketAttachmentSchema>;
export type ResolveSupportTicketBody = z.infer<typeof resolveSupportTicketSchema>;
export type AssignSupportTicketBody = z.infer<typeof assignSupportTicketSchema>;
export type UpdateSupportPriorityBody = z.infer<typeof updateSupportPrioritySchema>;
export type EscalateSupportTicketBody = z.infer<typeof escalateSupportTicketSchema>;
export type AddInternalNoteBody = z.infer<typeof addInternalNoteSchema>;
export type ListSupportTicketsQuery = z.infer<typeof listSupportTicketsQuerySchema>;
