import type {
  AgencyRole,
  DriverOnboardingStatus,
  MembershipStatus,
  VerificationStatus,
} from '../../generated/prisma/enums.js';

export interface AgencyMemberView {
  id: string;
  agencyId: string;
  userId: string;
  userName: string;
  userEmail: string;
  userPhoneNumber: string | null;
  role: AgencyRole;
  status: MembershipStatus;
  isActive: boolean;
  joinedAt: Date;
  revokedAt: Date | null;
}

export interface AgencyDriverRecordView {
  id: string;
  agencyId: string;
  driverProfileId: string;
  approvalStatus: VerificationStatus;
  onboardingStatus: DriverOnboardingStatus;
  canPublishJourneys: boolean;
  isActive: boolean;
  approvedAt: Date | null;
  suspendedAt: Date | null;
  rejectionReason: string | null;
}

export interface AgencyDriverListItemView extends AgencyDriverRecordView {
  userId: string;
  userName: string;
  userEmail: string;
  userPhoneNumber: string | null;
}
