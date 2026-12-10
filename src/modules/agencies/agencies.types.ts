import type {
  AgencyOperationalStatus,
  DocumentType,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';

export interface AgencyView {
  id: string;
  name: string;
  legalName: string | null;
  displayName: string | null;
  slug: string;
  contactEmail: string | null;
  contactPhone: string | null;
  addressLine1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string;
  registrationNumber: string | null;
  verificationStatus: VerificationStatus;
  workflowStatus: WorkflowVerificationStatus;
  operationalStatus: AgencyOperationalStatus;
  ownerId: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AgencyVerificationView {
  agencyId: string;
  workflowStatus: WorkflowVerificationStatus;
  operationalStatus: AgencyOperationalStatus;
  activeCaseId: string | null;
  documents: Array<{
    id: string;
    documentType: DocumentType;
    storageObjectId: string;
    expiresAt: Date | null;
    status: WorkflowVerificationStatus;
    rejectionReason: string | null;
    createdAt: Date;
  }>;
}
