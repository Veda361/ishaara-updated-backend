import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformPermissionWithError } from '../../middleware/platform-permission.js';
import { validateRequest } from '../../middleware/validation.js';
import { supportController } from './support.controller.js';
import {
  addInternalNoteSchema,
  addTicketAttachmentSchema,
  addTicketMessageSchema,
  assignSupportTicketSchema,
  createSupportTicketSchema,
  escalateSupportTicketSchema,
  listSupportTicketsQuerySchema,
  resolveSupportTicketSchema,
  supportTicketIdParamSchema,
  updateSupportPrioritySchema,
} from './support.schema.js';

export interface SupportRouterDeps {
  authMiddleware?: RequestHandler;
  reviewerMiddleware?: RequestHandler;
}

export function createSupportRouter(deps: SupportRouterDeps = {}): Router {
  const router = Router();
  const authenticate = deps.authMiddleware ?? requireAuth;
  const staffNotesOnly =
    deps.reviewerMiddleware ??
    requirePlatformPermissionWithError(
      'REVIEWER_REQUIRED',
      'Platform support or reviewer authorization is required for internal notes',
      'platform:support:notes',
    );
  const staffManageOnly =
    deps.reviewerMiddleware ??
    requirePlatformPermissionWithError(
      'REVIEWER_REQUIRED',
      'Platform support or reviewer authorization is required for this action',
      'platform:support:manage',
    );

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
    staffNotesOnly,
    validateRequest({ params: supportTicketIdParamSchema, body: addInternalNoteSchema }),
    supportController.addInternalNote,
  );
  router.post(
    '/tickets/:ticketId/assign',
    staffManageOnly,
    validateRequest({ params: supportTicketIdParamSchema, body: assignSupportTicketSchema }),
    supportController.assignTicket,
  );
  router.patch(
    '/tickets/:ticketId/priority',
    staffManageOnly,
    validateRequest({ params: supportTicketIdParamSchema, body: updateSupportPrioritySchema }),
    supportController.updatePriority,
  );
  router.post(
    '/tickets/:ticketId/escalate',
    staffManageOnly,
    validateRequest({ params: supportTicketIdParamSchema, body: escalateSupportTicketSchema }),
    supportController.escalateTicket,
  );
  router.post(
    '/tickets/:ticketId/resolve',
    staffManageOnly,
    validateRequest({ params: supportTicketIdParamSchema, body: resolveSupportTicketSchema }),
    supportController.resolveTicket,
  );

  return router;
}
