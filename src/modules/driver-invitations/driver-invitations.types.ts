import type { AgencyRole, InvitationStatus } from '../../generated/prisma/enums.js';

export interface AgencyInvitationSummary {
  id: string;
  agencyId: string;
  phoneNumber: string;
  email: string | null;
  targetRole: AgencyRole;
  status: InvitationStatus;
  expiresAt: Date;
  acceptedAt: Date | null;
  rejectedAt: Date | null;
  revokedAt: Date | null;
  lastSentAt: Date | null;
  resendCount: number;
  createdAt: Date;
}

export interface CreateInvitationResult {
  invitation: AgencyInvitationSummary;
  /**
   * Returned once upon creation/resend so the caller or notification channel
   * can deliver the invite link. Only the SHA-256 hash is persisted.
   */
  inviteToken: string;
}

export interface InvitationValidationView {
  valid: boolean;
  status: InvitationStatus;
  agencyId: string;
  agencyName: string;
  agencySlug: string;
  targetRole: AgencyRole;
  expiresAt: Date;
}

export interface AcceptInvitationResult {
  invitationId: string;
  agencyId: string;
  membershipId: string;
  role: AgencyRole;
  driverProfileId: string | null;
  alreadyAccepted: boolean;
}
