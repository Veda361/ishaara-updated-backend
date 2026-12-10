import type { Request, Response } from 'express';
import { WorkflowVerificationStatus } from '../../generated/prisma/enums.js';
import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { getRequiredParam } from '../../shared/utils/request-params.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import type { DocumentsService } from './documents.service.js';
import type {
  ConfirmUploadInput,
  PresignUploadInput,
  VerificationDecisionInput,
  VerificationReasonRequiredInput,
} from './verification.schema.js';
import {
  documentsService,
  verificationService,
  type VerificationService,
} from './verification.service.js';

export class VerificationController {
  constructor(
    private readonly docs: DocumentsService = documentsService,
    private readonly verification: VerificationService = verificationService,
  ) {}

  presignUpload = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const input = req.body as PresignUploadInput;
    const result = await this.docs.requestPresignedUpload({
      userId: req.auth.user.id,
      input,
    });
    sendCreated(res, result, 'Presigned upload URL generated');
  };

  confirmUpload = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const storageObjectId = getRequiredParam(req, 'storageObjectId');
    const { checksumSha256 } = (req.body ?? {}) as ConfirmUploadInput;
    const result = await this.docs.confirmUpload({
      storageObjectId,
      userId: req.auth.user.id,
      ...(checksumSha256 ? { checksumSha256 } : {}),
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, result, 'Document upload confirmed');
  };

  getDownloadUrl = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const storageObjectId = getRequiredParam(req, 'storageObjectId');
    const result = await this.docs.createAuthorizedDownloadUrl({
      storageObjectId,
      actorUserId: req.auth.user.id,
      isPlatformReviewer: req.auth.user.isPlatformReviewer,
    });
    sendSuccess(res, result, 'Authorized presigned download URL generated');
  };

  getCase = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const caseId = getRequiredParam(req, 'caseId');
    const found = await this.verification.getCaseDetails({
      caseId,
      actorUserId: req.auth.user.id,
      isPlatformReviewer: req.auth.user.isPlatformReviewer,
    });
    sendSuccess(res, found, 'Verification case retrieved');
  };

  startReview = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const caseId = getRequiredParam(req, 'caseId');
    const { notes } = (req.body ?? {}) as VerificationDecisionInput;
    const updated = await this.verification.transitionVerification({
      caseId,
      targetStatus: WorkflowVerificationStatus.UNDER_REVIEW,
      reviewerUserId: req.auth.user.id,
      ...(notes ? { notes } : {}),
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Verification case moved to UNDER_REVIEW');
  };

  approve = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const caseId = getRequiredParam(req, 'caseId');
    const { notes } = (req.body ?? {}) as VerificationDecisionInput;
    const updated = await this.verification.transitionVerification({
      caseId,
      targetStatus: WorkflowVerificationStatus.APPROVED,
      reviewerUserId: req.auth.user.id,
      ...(notes ? { notes } : {}),
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Verification case approved');
  };

  reject = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const caseId = getRequiredParam(req, 'caseId');
    const { reason, notes } = req.body as VerificationReasonRequiredInput;
    const updated = await this.verification.transitionVerification({
      caseId,
      targetStatus: WorkflowVerificationStatus.REJECTED,
      reviewerUserId: req.auth.user.id,
      reason,
      ...(notes ? { notes } : {}),
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Verification case rejected');
  };

  requestResubmission = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const caseId = getRequiredParam(req, 'caseId');
    const { reason, notes } = req.body as VerificationReasonRequiredInput;
    const updated = await this.verification.transitionVerification({
      caseId,
      targetStatus: WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
      reviewerUserId: req.auth.user.id,
      reason,
      ...(notes ? { notes } : {}),
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Resubmission requested for verification case');
  };

  suspend = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) {
      throw new UnauthorizedError();
    }
    const caseId = getRequiredParam(req, 'caseId');
    const { reason, notes } = req.body as VerificationReasonRequiredInput;
    const updated = await this.verification.transitionVerification({
      caseId,
      targetStatus: WorkflowVerificationStatus.SUSPENDED,
      reviewerUserId: req.auth.user.id,
      reason,
      ...(notes ? { notes } : {}),
      requestId: req.requestId,
      ...(req.ip ? { ipAddress: req.ip } : {}),
    });
    sendSuccess(res, updated, 'Verification case suspended');
  };
}
