import type {
  DocumentType,
  DriverCategory,
  DriverOnboardingStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';

export interface DriverAgencyAssociationView {
  id: string;
  agencyId: string;
  agencyName: string;
  approvalStatus: VerificationStatus;
  onboardingStatus: DriverOnboardingStatus;
  canPublishJourneys: boolean;
  isActive: boolean;
  joinedAt: Date | null;
}

export interface DriverProfileView {
  id: string;
  userId: string;
  driverCategory: DriverCategory;
  profilePhotoObjectKey: string | null;
  verificationStatus: VerificationStatus;
  workflowStatus: WorkflowVerificationStatus;
  onboardingStatus: DriverOnboardingStatus;
  licenceReference: string | null;
  licenceExpiresAt: Date | null;
  isPlatformApproved: boolean;
  approvedAt: Date | null;
  rejectionReason: string | null;
  isAvailable: boolean;
  agencyAssociations: DriverAgencyAssociationView[];
  createdAt: Date;
  updatedAt: Date;
}

export interface DriverDocumentView {
  id: string;
  documentType: DocumentType;
  storageObjectId: string;
  expiresAt: Date | null;
  status: WorkflowVerificationStatus;
  rejectionReason: string | null;
  createdAt: Date;
}

export interface DriverVerificationView {
  driverProfileId: string;
  workflowStatus: WorkflowVerificationStatus;
  onboardingStatus: DriverOnboardingStatus;
  isPlatformApproved: boolean;
  rejectionReason: string | null;
  activeCaseId: string | null;
  documents: DriverDocumentView[];
}
