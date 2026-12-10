import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendCreated, sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type {
  AddInternalNoteBody,
  AddTicketAttachmentBody,
  AddTicketMessageBody,
  CreateSupportTicketBody,
  ListSupportTicketsQuery,
  ResolveSupportTicketBody,
} from './support.schema.js';
import { supportService } from './support.service.js';

function requireActor(req: Request) {
  if (!req.auth) {
    throw new UnauthorizedError('Authentication required');
  }
  return {
    userId: req.auth.user.id,
    isPlatformReviewer: req.auth.user.isPlatformReviewer,
  };
}

export const supportController = {
  createTicket: async (req: Request, res: Response): Promise<void> => {
    const actor = requireActor(req);
    const body = req.body as CreateSupportTicketBody;
    const ticket = await supportService.createTicket({
      actorUserId: actor.userId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, ticket, 'Support ticket created');
  },

  listMyTickets: async (req: Request, res: Response): Promise<void> => {
    const actor = requireActor(req);
    const validated = res.locals['validated'] as { query?: ListSupportTicketsQuery } | undefined;
    const query = validated?.query ?? { page: 1, limit: 20 };
    const { items, total } = await supportService.listMyTickets(actor.userId, query);
    sendPaginated(
      res,
      items,
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      'Support tickets retrieved',
    );
  },

  getTicket: async (req: Request, res: Response): Promise<void> => {
    const actor = requireActor(req);
    const ticketId = getRequiredParam(req, 'ticketId');
    const ticket = await supportService.getTicketDetail(actor, ticketId);
    sendSuccess(res, ticket, 'Support ticket retrieved');
  },

  addMessage: async (req: Request, res: Response): Promise<void> => {
    const actor = requireActor(req);
    const ticketId = getRequiredParam(req, 'ticketId');
    const body = req.body as AddTicketMessageBody;
    const msg = await supportService.addMessage({
      actor,
      ticketId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, msg, 'Support message added');
  },

  addAttachment: async (req: Request, res: Response): Promise<void> => {
    const actor = requireActor(req);
    const ticketId = getRequiredParam(req, 'ticketId');
    const body = req.body as AddTicketAttachmentBody;
    const attachment = await supportService.addAttachment({
      actor,
      ticketId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, attachment, 'Support attachment recorded');
  },

  addInternalNote: async (req: Request, res: Response): Promise<void> => {
    const actor = requireActor(req);
    const ticketId = getRequiredParam(req, 'ticketId');
    const body = req.body as AddInternalNoteBody;
    const note = await supportService.addInternalNote({
      actor,
      ticketId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendCreated(res, note, 'Internal support note added');
  },

  resolveTicket: async (req: Request, res: Response): Promise<void> => {
    const actor = requireActor(req);
    const ticketId = getRequiredParam(req, 'ticketId');
    const body = req.body as ResolveSupportTicketBody;
    const ticket = await supportService.resolveTicket({
      actor,
      ticketId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, ticket, 'Support ticket resolved');
  },
};
