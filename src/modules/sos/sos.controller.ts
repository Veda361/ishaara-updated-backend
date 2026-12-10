import type { Request, Response } from 'express';
import { resolvePlatformAuthForUser } from '../../middleware/platform-permission.js';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import type {
  AssignSosBody,
  CreateSosBody,
  ResolveSosBody,
  SosActionNotesBody,
} from './sos.schema.js';
import { sosService } from './sos.service.js';

async function requireActor(req: Request) {
  if (!req.auth) {
    throw new UnauthorizedError('Authentication required');
  }
  const platformAuth =
    req.platformAuth ??
    (await resolvePlatformAuthForUser({
      userId: req.auth.user.id,
      isPlatformReviewer: req.auth.user.isPlatformReviewer,
      ...(req.auth.user.platformRoles ? { preloadedRoles: req.auth.user.platformRoles } : {}),
      ...(req.auth.user.platformPermissions
        ? { preloadedPermissions: req.auth.user.platformPermissions }
        : {}),
    }));
  req.platformAuth = platformAuth;

  return {
    userId: req.auth.user.id,
    isPlatformReviewer: req.auth.user.isPlatformReviewer,
    canManageSos:
      req.auth.user.isPlatformReviewer || platformAuth.permissions.has('platform:sos:manage'),
    actorRole: platformAuth.primaryRole,
  };
}

export const sosController = {
  trigger: async (req: Request, res: Response): Promise<void> => {
    const actor = await requireActor(req);
    const body = req.body as CreateSosBody;
    const { incident, idempotentReplay } = await sosService.triggerSos({
      actorUserId: actor.userId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });

    if (idempotentReplay) {
      sendSuccess(res, incident, 'Existing SOS incident returned');
      return;
    }
    sendCreated(res, incident, 'SOS incident created and safety workflow activated');
  },

  listMine: async (req: Request, res: Response): Promise<void> => {
    const actor = await requireActor(req);
    const incidents = await sosService.listMyIncidents(actor.userId);
    sendSuccess(res, incidents, 'SOS incidents retrieved');
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const actor = await requireActor(req);
    const incidentId = getRequiredParam(req, 'incidentId');
    const incident = await sosService.getIncidentById(actor, incidentId);
    sendSuccess(res, incident, 'SOS incident retrieved');
  },

  acknowledge: async (req: Request, res: Response): Promise<void> => {
    const actor = await requireActor(req);
    const incidentId = getRequiredParam(req, 'incidentId');
    const body = (req.body ?? {}) as SosActionNotesBody;
    const incident = await sosService.acknowledgeIncident({
      actor,
      incidentId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, incident, 'SOS incident acknowledged');
  },

  escalate: async (req: Request, res: Response): Promise<void> => {
    const actor = await requireActor(req);
    const incidentId = getRequiredParam(req, 'incidentId');
    const body = (req.body ?? {}) as SosActionNotesBody;
    const incident = await sosService.escalateIncident({
      actor,
      incidentId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, incident, 'SOS incident escalated');
  },

  resolve: async (req: Request, res: Response): Promise<void> => {
    const actor = await requireActor(req);
    const incidentId = getRequiredParam(req, 'incidentId');
    const body = req.body as ResolveSosBody;
    const incident = await sosService.resolveIncident({
      actor,
      incidentId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, incident, 'SOS incident resolved');
  },

  close: async (req: Request, res: Response): Promise<void> => {
    const actor = await requireActor(req);
    const incidentId = getRequiredParam(req, 'incidentId');
    const body = (req.body ?? {}) as SosActionNotesBody;
    const incident = await sosService.closeIncident({
      actor,
      incidentId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, incident, 'SOS incident closed');
  },

  assign: async (req: Request, res: Response): Promise<void> => {
    const actor = await requireActor(req);
    const incidentId = getRequiredParam(req, 'incidentId');
    const body = req.body as AssignSosBody;
    const incident = await sosService.assignIncident({
      actor,
      incidentId,
      input: body,
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, incident, 'SOS incident assigned');
  },
};
