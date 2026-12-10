import { WorkflowVerificationStatus } from '../../generated/prisma/enums.js';
import { ConflictError } from '../../shared/errors/app-error.js';

const ALLOWED_TRANSITIONS: Record<
  WorkflowVerificationStatus,
  readonly WorkflowVerificationStatus[]
> = {
  [WorkflowVerificationStatus.NOT_SUBMITTED]: [WorkflowVerificationStatus.PENDING_REVIEW],
  [WorkflowVerificationStatus.PENDING_REVIEW]: [
    WorkflowVerificationStatus.UNDER_REVIEW,
    WorkflowVerificationStatus.APPROVED,
    WorkflowVerificationStatus.REJECTED,
    WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
  ],
  [WorkflowVerificationStatus.UNDER_REVIEW]: [
    WorkflowVerificationStatus.APPROVED,
    WorkflowVerificationStatus.REJECTED,
    WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
  ],
  [WorkflowVerificationStatus.RESUBMISSION_REQUIRED]: [WorkflowVerificationStatus.PENDING_REVIEW],
  [WorkflowVerificationStatus.REJECTED]: [WorkflowVerificationStatus.PENDING_REVIEW],
  [WorkflowVerificationStatus.APPROVED]: [WorkflowVerificationStatus.SUSPENDED],
  [WorkflowVerificationStatus.SUSPENDED]: [
    WorkflowVerificationStatus.UNDER_REVIEW,
    WorkflowVerificationStatus.APPROVED,
  ],
};

export function isValidVerificationTransition(
  from: WorkflowVerificationStatus,
  to: WorkflowVerificationStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertVerificationTransition(
  from: WorkflowVerificationStatus,
  to: WorkflowVerificationStatus,
): void {
  if (!isValidVerificationTransition(from, to)) {
    throw new ConflictError(
      `Invalid verification status transition from ${from} to ${to}`,
      'INVALID_VERIFICATION_TRANSITION',
    );
  }
}
