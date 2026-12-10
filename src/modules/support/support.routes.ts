import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformReviewer } from '../../middleware/platform-reviewer.js';
import { validateRequest } from '../../middleware/validation.js';
import { supportController } from './support.controller.js';
import {
  addInternalNoteSchema,
  addTicketAttachmentSchema,
  addTicketMessageSchema,
  createSupportTicketSchema,
  listSupportTicketsQuerySchema,
  resolveSupportTicketSchema,
  supportTicketIdParamSchema,
} from './support.schema.js';

export interface SupportRouterDeps {
  authMiddleware?: RequestHandler;
  reviewerMiddleware?: RequestHandler;
}

export function createSupportRouter(deps: SupportRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;
  const reviewerOnly = deps.reviewerMiddleware ?? requirePlatformReviewer;

  router.use(authenticate);

  router.post(
    '/tickets',
    validateRequest({ body: createSupportTicketSchema }),
    supportController.createTicket,
  );
  router.get(
    '/tickets/me',
    validateRequest({ query: listSupportTicketsQuerySchema }),
    supportController.listMyTickets,
  );
  router.get(
    '/tickets/:ticketId',
    validateRequest({ params: supportTicketIdParamSchema }),
    supportController.getTicket,
  );
  router.post(
    '/tickets/:ticketId/messages',
    validateRequest({ params: supportTicketIdParamSchema, body: addTicketMessageSchema }),
    supportController.addMessage,
  );
  router.post(
    '/tickets/:ticketId/attachments',
    validateRequest({ params: supportTicketIdParamSchema, body: addTicketAttachmentSchema }),
    supportController.addAttachment,
  );
  router.post(
    '/tickets/:ticketId/internal-notes',
    reviewerOnly,
    validateRequest({ params: supportTicketIdParamSchema, body: addInternalNoteSchema }),
    supportController.addInternalNote,
  );
  router.post(
    '/tickets/:ticketId/resolve',
    reviewerOnly,
    validateRequest({ params: supportTicketIdParamSchema, body: resolveSupportTicketSchema }),
    supportController.resolveTicket,
  );

  return router;
}
