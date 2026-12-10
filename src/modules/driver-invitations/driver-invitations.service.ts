import type { AuthenticatedUser } from '../../auth/session.service.js';
import { env } from '../../config/env.js';
import { InvitationStatus } from '../../generated/prisma/enums.js';
import { enqueueEmailJob } from '../../jobs/producers/phase2-jobs.js';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/app-error.js';
import {
  generateRawInvitationToken,
  hashInvitationToken,
  prismaDriverInvitationsRepository,
  toInvitationValidationView,
  type DriverInvitationsRepository,
  type InvitationLookupRecord,
} from './driver-invitations.repository.js';
import type { CreateInvitationInput } from './driver-invitations.schema.js';
import type {
  AcceptInvitationResult,
  AgencyInvitationSummary,
  CreateInvitationResult,
  InvitationValidationView,
} from './driver-invitations.types.js';

export function assertRecipientMatchesInvitation(
  user: Pick<AuthenticatedUser, 'phoneNumber' | 'phoneNumberVerified' | 'email' | 'emailVerified'>,
  invitation: Pick<InvitationLookupRecord, 'phoneNumber' | 'email'>,
): void {
  const phoneMatches =
    Boolean(user.phoneNumber) &&
    user.phoneNumberVerified &&
    user.phoneNumber === invitation.phoneNumber;

  const emailMatches =
    Boolean(invitation.email) &&
    user.emailVerified &&
    user.email.toLowerCase() === invitation.email?.toLowerCase();

  if (!phoneMatches && !emailMatches) {
    throw new ForbiddenError(
      'Authenticated account does not match the invited recipient phone or verified email',
      'INVITATION_IDENTITY_MISMATCH',
    );
  }
}

export class DriverInvitationsService {
  constructor(
    private readonly repo: DriverInvitationsRepository = prismaDriverInvitationsRepository,
  ) {}

  async createInvitation(params: {
    agencyId: string;
    invitedByUserId: string;
    input: CreateInvitationInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<CreateInvitationResult> {
    const rawToken = generateRawInvitationToken();
    const tokenHash = hashInvitationToken(rawToken);
    const expiresAt = new Date(Date.now() + env.INVITATION_TTL_HOURS * 60 * 60 * 1000);

    const { invitation, agencyName } = await this.repo.createInvitation({
      agencyId: params.agencyId,
      invitedByUserId: params.invitedByUserId,
      phoneNumber: params.input.phoneNumber,
      ...(params.input.email ? { email: params.input.email } : {}),
      targetRole: params.input.targetRole,
      tokenHash,
      expiresAt,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });

    if (invitation.email) {
      await enqueueEmailJob({
        idempotencyKey: `invite-${invitation.id}-${invitation.resendCount}`,
        to: invitation.email,
        subject: `Invitation to join ${agencyName} on ISHAARA`,
        text: `You have been invited to join ${agencyName} on ISHAARA as ${invitation.targetRole}. Use your invitation token in the Driver App before ${invitation.expiresAt.toISOString()}.`,
        category: 'DRIVER_INVITATION',
      });
    }

    return {
      invitation,
      inviteToken: rawToken,
    };
  }

  async listInvitations(agencyId: string): Promise<AgencyInvitationSummary[]> {
    return this.repo.listByAgency(agencyId);
  }

  async resendInvitation(params: {
    agencyId: string;
    invitationId: string;
    actorUserId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<CreateInvitationResult> {
    const rawToken = generateRawInvitationToken();
    const newTokenHash = hashInvitationToken(rawToken);
    const newExpiresAt = new Date(Date.now() + env.INVITATION_TTL_HOURS * 60 * 60 * 1000);

    const result = await this.repo.resendInvitation({
      agencyId: params.agencyId,
      invitationId: params.invitationId,
      actorUserId: params.actorUserId,
      newTokenHash,
      newExpiresAt,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });

    if (!result) {
      throw new NotFoundError('Invitation not found', 'INVITATION_NOT_FOUND');
    }

    if (result.invitation.email) {
      await enqueueEmailJob({
        idempotencyKey: `invite-${result.invitation.id}-${result.invitation.resendCount}`,
        to: result.invitation.email,
        subject: `Reminder: Invitation to join ${result.agencyName} on ISHAARA`,
        text: `Your invitation to join ${result.agencyName} on ISHAARA has been refreshed. Complete onboarding before ${result.invitation.expiresAt.toISOString()}.`,
        category: 'INVITATION_REMINDER',
      });
    }

    return {
      invitation: result.invitation,
      inviteToken: rawToken,
    };
  }

  async revokeInvitation(params: {
    agencyId: string;
    invitationId: string;
    actorUserId: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyInvitationSummary> {
    const revoked = await this.repo.revokeInvitation(params);
    if (!revoked) {
      throw new NotFoundError('Invitation not found', 'INVITATION_NOT_FOUND');
    }
    return revoked;
  }

  async validateInvitationToken(rawToken: string): Promise<InvitationValidationView> {
    const tokenHash = hashInvitationToken(rawToken);
    const record = await this.repo.findByTokenHash(tokenHash);
    if (!record) {
      throw new NotFoundError('Invitation token not found', 'INVITATION_NOT_FOUND');
    }

    if (record.status === InvitationStatus.PENDING && record.expiresAt <= new Date()) {
      await this.repo.markExpired(record.id);
    }

    return toInvitationValidationView(record);
  }

  async acceptInvitationByToken(params: {
    rawToken: string;
    user: AuthenticatedUser;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AcceptInvitationResult> {
    const tokenHash = hashInvitationToken(params.rawToken);
    const record = await this.repo.findByTokenHash(tokenHash);
    if (!record) {
      throw new NotFoundError('Invitation token not found', 'INVITATION_NOT_FOUND');
    }

    assertRecipientMatchesInvitation(params.user, record);

    if (record.status === InvitationStatus.PENDING && record.expiresAt <= new Date()) {
      await this.repo.markExpired(record.id);
      throw new AppError('Invitation has expired', 410, 'INVITATION_EXPIRED');
    }

    if (
      record.status === InvitationStatus.REVOKED ||
      record.status === InvitationStatus.REJECTED ||
      record.status === InvitationStatus.EXPIRED
    ) {
      throw new ConflictError(
        `Invitation cannot be accepted in status ${record.status}`,
        record.status === InvitationStatus.EXPIRED ? 'INVITATION_EXPIRED' : 'INVITATION_INACTIVE',
      );
    }

    return this.repo.acceptInvitation({
      invitationId: record.id,
      userId: params.user.id,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });
  }

  async rejectInvitationByToken(params: {
    rawToken: string;
    user: AuthenticatedUser;
    requestId?: string;
    ipAddress?: string;
  }): Promise<{ rejected: true; invitationId: string }> {
    const tokenHash = hashInvitationToken(params.rawToken);
    const record = await this.repo.findByTokenHash(tokenHash);
    if (!record) {
      throw new NotFoundError('Invitation token not found', 'INVITATION_NOT_FOUND');
    }

    assertRecipientMatchesInvitation(params.user, record);

    if (record.status === InvitationStatus.PENDING && record.expiresAt <= new Date()) {
      await this.repo.markExpired(record.id);
      throw new AppError('Invitation has expired', 410, 'INVITATION_EXPIRED');
    }

    await this.repo.rejectInvitation({
      invitationId: record.id,
      userId: params.user.id,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });

    return { rejected: true, invitationId: record.id };
  }
}

export const driverInvitationsService = new DriverInvitationsService();
