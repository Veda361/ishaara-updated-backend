import { Router } from 'express';
import { requireAuth } from '../../middleware/authentication.js';
import { requirePlatformReviewer } from '../../middleware/platform-reviewer.js';
import { validateRequest } from '../../middleware/validation.js';
import type { DocumentsService } from './documents.service.js';
import { VerificationController } from './verification.controller.js';
import {
  confirmUploadSchema,
  listMyDocumentsQuerySchema,
  presignUploadSchema,
  storageObjectIdParamsSchema,
  verificationCaseIdParamsSchema,
  verificationDecisionSchema,
  verificationReasonRequiredSchema,
  verificationResubmissionSchema,
} from './verification.schema.js';
import type { VerificationService } from './verification.service.js';

export function createDocumentsRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    documentsService?: DocumentsService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const controller = new VerificationController(options.documentsService, undefined);

  router.use(authenticate);

  router.get(
    '/mine',
    validateRequest({ query: listMyDocumentsQuerySchema }),
    controller.listMyDocuments,
  );

  router.post(
    '/presign-upload',
    validateRequest({ body: presignUploadSchema }),
    controller.presignUpload,
  );

  router.post(
    '/:storageObjectId/confirm',
    validateRequest({ params: storageObjectIdParamsSchema, body: confirmUploadSchema }),
    controller.confirmUpload,
  );

  router.get(
    '/:storageObjectId/download-url',
    validateRequest({ params: storageObjectIdParamsSchema }),
    controller.getDownloadUrl,
  );

  return router;
}

export function createVerificationRouter(
  options: {
    authMiddleware?: typeof requireAuth;
    reviewerMiddleware?: typeof requirePlatformReviewer;
    verificationService?: VerificationService;
  } = {},
): Router {
  const router = Router();
  const authenticate = options.authMiddleware ?? requireAuth;
  const reviewerOnly = options.reviewerMiddleware ?? requirePlatformReviewer;
  const controller = new VerificationController(undefined, options.verificationService);

  router.use(authenticate);

  router.get(
    '/cases/:caseId',
    validateRequest({ params: verificationCaseIdParamsSchema }),
    controller.getCase,
  );

  router.post(
    '/cases/:caseId/start-review',
    reviewerOnly,
    validateRequest({ params: verificationCaseIdParamsSchema, body: verificationDecisionSchema }),
    controller.startReview,
  );

  router.post(
    '/cases/:caseId/approve',
    reviewerOnly,
    validateRequest({ params: verificationCaseIdParamsSchema, body: verificationDecisionSchema }),
    controller.approve,
  );

  router.post(
    '/cases/:caseId/reject',
    reviewerOnly,
    validateRequest({
      params: verificationCaseIdParamsSchema,
      body: verificationReasonRequiredSchema,
    }),
    controller.reject,
  );

  router.post(
    '/cases/:caseId/request-resubmission',
    reviewerOnly,
    validateRequest({
      params: verificationCaseIdParamsSchema,
      body: verificationResubmissionSchema,
    }),
    controller.requestResubmission,
  );

  router.post(
    '/cases/:caseId/suspend',
    reviewerOnly,
    validateRequest({
      params: verificationCaseIdParamsSchema,
      body: verificationReasonRequiredSchema,
    }),
    controller.suspend,
  );

  return router;
}
