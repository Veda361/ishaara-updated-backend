import type {
  AccountStatus,
  AgencyRole,
  GlobalRole,
  MembershipStatus,
} from '../../generated/prisma/enums.js';

export interface UserAgencyMembershipSummary {
  agencyId: string;
  agencyName: string;
  role: AgencyRole;
  status: MembershipStatus;
}

export interface UserProfileView {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  phoneNumber: string | null;
  phoneNumberVerified: boolean;
  globalRole: GlobalRole;
  accountStatus: AccountStatus;
  image: string | null;
  createdAt: Date;
  updatedAt: Date;
  agencyMemberships: UserAgencyMembershipSummary[];
}

export interface AccountStatusView {
  id: string;
  accountStatus: AccountStatus;
  isActive: boolean;
  deactivatedAt: Date | null;
  deletionRequestedAt: Date | null;
  deletedAt: Date | null;
}

export interface UserSessionView {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  expiresAt: Date;
  createdAt: Date;
  isCurrent: boolean;
}
