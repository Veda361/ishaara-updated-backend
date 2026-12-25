import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { WorkflowVerificationStatus } from '../../generated/prisma/enums.js';
import { getValidatedQuery } from '../../middleware/validation.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendPaginated, sendSuccess } from '../../shared/utils/response.js';
import type {
  VerificationDecisionInput,
  VerificationReasonRequiredInput,
  VerificationResubmissionInput,
} from '../verification/verification.schema.js';
import { adminDriverVerificationService } from './admin-driver-verification.service.js';
import type {
  adminAgenciesQuerySchema,
  adminBookingsQuerySchema,
  adminDriverVerificationsQuerySchema,
  adminDriversQuerySchema,
  adminJourneysQuerySchema,
  adminPaginationQuerySchema,
  adminPaymentsQuerySchema,
  adminReasonBodySchema,
  adminRefundsQuerySchema,
  adminReviewBookingBodySchema,
  adminSettlementsQuerySchema,
  adminSosQuerySchema,
  adminSupportQuerySchema,
  adminUsersQuerySchema,
  adminVehiclesQuerySchema,
  AssignPlatformRoleBody,
} from './admin.schema.js';
import { adminService, type AdminActor } from './admin.service.js';

function actorFromRequest(req: Request): AdminActor {
  if (!req.auth) {
    throw new Error('Authentication required');
  }
  return {
    userId: req.auth.user.id,
    actorRole: req.platformAuth?.primaryRole ?? 'PLATFORM_ADMIN',
    requestId: req.requestId,
    ...(req.ip ? { ipAddress: req.ip } : {}),
  };
}

function pageMeta(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

export class AdminController {
  overview = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const overview = await adminService.getPlatformOverview();
      sendSuccess(res, overview, 'Platform overview retrieved');
    } catch (error) {
      next(error);
    }
  };

  listUsers = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminUsersQuerySchema>>(res);
      const result = await adminService.listUsers(q);
      sendPaginated(res, result.items, pageMeta(q.page, q.limit, result.total), 'Users listed');
    } catch (error) {
      next(error);
    }
  };

  listDrivers = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminDriversQuerySchema>>(res);
      const result = await adminService.listDrivers(q);
      sendPaginated(res, result.items, pageMeta(q.page, q.limit, result.total), 'Drivers listed');
    } catch (error) {
      next(error);
    }
  };

  driverVerificationSummary = async (
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const summary = await adminDriverVerificationService.getSummary();
      sendSuccess(res, summary, 'Driver verification summary retrieved');
    } catch (error) {
      next(error);
    }
  };

  listDriverVerifications = async (
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminDriverVerificationsQuerySchema>>(res);
      const result = await adminDriverVerificationService.listDriverVerifications(q);
      sendSuccess(res, result.items, 'Driver verification requests listed', 200, {
        pagination: pageMeta(q.page, q.limit, result.total),
        summary: result.summary,
      });
    } catch (error) {
      next(error);
    }
  };

  getDriverVerificationDetail = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const driverProfileId = getRequiredParam(req, 'driverProfileId');
      const detail =
        await adminDriverVerificationService.getDriverVerificationDetail(driverProfileId);
      sendSuccess(res, detail, 'Driver verification details retrieved');
    } catch (error) {
      next(error);
    }
  };

  startDriverVerificationReview = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const driverProfileId = getRequiredParam(req, 'driverProfileId');
      const { notes } = (req.body ?? {}) as VerificationDecisionInput;
      const updated = await adminDriverVerificationService.transitionByDriverProfile({
        actor: actorFromRequest(req),
        driverProfileId,
        targetStatus: WorkflowVerificationStatus.UNDER_REVIEW,
        ...(notes ? { notes } : {}),
      });
      sendSuccess(res, updated, 'Driver verification moved to UNDER_REVIEW');
    } catch (error) {
      next(error);
    }
  };

  approveDriverVerification = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const driverProfileId = getRequiredParam(req, 'driverProfileId');
      const { notes } = (req.body ?? {}) as VerificationDecisionInput;
      const updated = await adminDriverVerificationService.transitionByDriverProfile({
        actor: actorFromRequest(req),
        driverProfileId,
        targetStatus: WorkflowVerificationStatus.APPROVED,
        ...(notes ? { notes } : {}),
      });
      sendSuccess(res, updated, 'Driver verification approved');
    } catch (error) {
      next(error);
    }
  };

  rejectDriverVerification = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const driverProfileId = getRequiredParam(req, 'driverProfileId');
      const { reason, notes } = req.body as VerificationReasonRequiredInput;
      const updated = await adminDriverVerificationService.transitionByDriverProfile({
        actor: actorFromRequest(req),
        driverProfileId,
        targetStatus: WorkflowVerificationStatus.REJECTED,
        reason,
        ...(notes ? { notes } : {}),
      });
      sendSuccess(res, updated, 'Driver verification rejected');
    } catch (error) {
      next(error);
    }
  };

  requestDriverResubmission = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const driverProfileId = getRequiredParam(req, 'driverProfileId');
      const { reason, notes, documentIds } = req.body as VerificationResubmissionInput;
      const updated = await adminDriverVerificationService.transitionByDriverProfile({
        actor: actorFromRequest(req),
        driverProfileId,
        targetStatus: WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
        reason,
        ...(notes ? { notes } : {}),
        ...(documentIds && documentIds.length > 0 ? { documentIds } : {}),
      });
      sendSuccess(res, updated, 'Document resubmission requested for driver');
    } catch (error) {
      next(error);
    }
  };

  listAgencies = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminAgenciesQuerySchema>>(res);
      const result = await adminService.listAgencies(q);
      sendPaginated(res, result.items, pageMeta(q.page, q.limit, result.total), 'Agencies listed');
    } catch (error) {
      next(error);
    }
  };

  listVehicles = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminVehiclesQuerySchema>>(res);
      const result = await adminService.listVehicles(q);
      sendPaginated(res, result.items, pageMeta(q.page, q.limit, result.total), 'Vehicles listed');
    } catch (error) {
      next(error);
    }
  };

  listJourneys = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminJourneysQuerySchema>>(res);
      const result = await adminService.listJourneys(q);
      sendPaginated(res, result.items, pageMeta(q.page, q.limit, result.total), 'Journeys listed');
    } catch (error) {
      next(error);
    }
  };

  listBookings = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminBookingsQuerySchema>>(res);
      const result = await adminService.listBookings(q);
      sendPaginated(res, result.items, pageMeta(q.page, q.limit, result.total), 'Bookings listed');
    } catch (error) {
      next(error);
    }
  };

  listPayments = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminPaymentsQuerySchema>>(res);
      const result = await adminService.listPayments(q);
      sendPaginated(res, result.items, pageMeta(q.page, q.limit, result.total), 'Payments listed');
    } catch (error) {
      next(error);
    }
  };

  listRefunds = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminRefundsQuerySchema>>(res);
      const result = await adminService.listRefunds(q);
      sendPaginated(res, result.items, pageMeta(q.page, q.limit, result.total), 'Refunds listed');
    } catch (error) {
      next(error);
    }
  };

  listSettlements = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminSettlementsQuerySchema>>(res);
      const result = await adminService.listSettlements(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Settlements listed',
      );
    } catch (error) {
      next(error);
    }
  };

  listSos = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminSosQuerySchema>>(res);
      const result = await adminService.listSosIncidents(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'SOS incidents listed',
      );
    } catch (error) {
      next(error);
    }
  };

  listSupportTickets = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminSupportQuerySchema>>(res);
      const result = await adminService.listSupportTickets(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Support tickets listed',
      );
    } catch (error) {
      next(error);
    }
  };

  suspendUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = getRequiredParam(req, 'userId');
      const body = req.body as z.infer<typeof adminReasonBodySchema>;
      const updated = await adminService.suspendUser(actorFromRequest(req), userId, body.reason);
      sendSuccess(res, updated, 'User account suspended');
    } catch (error) {
      next(error);
    }
  };

  reactivateUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = getRequiredParam(req, 'userId');
      const body = req.body as z.infer<typeof adminReasonBodySchema>;
      const updated = await adminService.reactivateUser(actorFromRequest(req), userId, body.reason);
      sendSuccess(res, updated, 'User account reactivated');
    } catch (error) {
      next(error);
    }
  };

  suspendAgency = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agencyId = getRequiredParam(req, 'agencyId');
      const body = req.body as z.infer<typeof adminReasonBodySchema>;
      const updated = await adminService.suspendAgency(
        actorFromRequest(req),
        agencyId,
        body.reason,
      );
      sendSuccess(res, updated, 'Agency suspended');
    } catch (error) {
      next(error);
    }
  };

  reactivateAgency = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const agencyId = getRequiredParam(req, 'agencyId');
      const body = req.body as z.infer<typeof adminReasonBodySchema>;
      const updated = await adminService.reactivateAgency(
        actorFromRequest(req),
        agencyId,
        body.reason,
      );
      sendSuccess(res, updated, 'Agency reactivated');
    } catch (error) {
      next(error);
    }
  };

  reviewBooking = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const bookingId = getRequiredParam(req, 'bookingId');
      const body = req.body as z.infer<typeof adminReviewBookingBodySchema>;
      const result = await adminService.reviewSuspiciousBooking(
        actorFromRequest(req),
        bookingId,
        body,
      );
      sendSuccess(res, result, 'Booking administrative review recorded');
    } catch (error) {
      next(error);
    }
  };

  listRoles = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const q = getValidatedQuery<z.infer<typeof adminPaginationQuerySchema>>(res);
      const result = await adminService.listRoleAssignments(q);
      sendPaginated(
        res,
        result.items,
        pageMeta(q.page, q.limit, result.total),
        'Platform role assignments listed',
      );
    } catch (error) {
      next(error);
    }
  };

  assignRole = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = req.body as AssignPlatformRoleBody;
      const assignment = await adminService.assignPlatformRole(actorFromRequest(req), body);
      sendSuccess(res, assignment, 'Platform role assigned', 201);
    } catch (error) {
      next(error);
    }
  };

  revokeRole = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const assignmentId = getRequiredParam(req, 'assignmentId');
      const body = req.body as z.infer<typeof adminReasonBodySchema>;
      const assignment = await adminService.revokePlatformRole(
        actorFromRequest(req),
        assignmentId,
        body.reason,
      );
      sendSuccess(res, assignment, 'Platform role revoked');
    } catch (error) {
      next(error);
    }
  };
}

export const adminController = new AdminController();
