import type {
  DocumentOwnerType,
  DocumentType,
  StorageUploadStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';

export interface PresignedUploadResult {
  storageObjectId: string;
  objectKey: string;
  uploadUrl: string;
  expiresInSeconds: number;
  requiredHeaders: {
    'Content-Type': string;
  };
}

export interface StorageObjectView {
  id: string;
  objectKey: string;
  bucket: string;
  ownerUserId: string;
  mimeType: string;
  fileExtension: string;
  sizeBytes: number;
  uploadStatus: StorageUploadStatus;
  uploadedAt: Date | null;
}

export interface PresignedDownloadResult {
  storageObjectId: string;
  downloadUrl: string;
  expiresInSeconds: number;
}

export interface OwnedStorageDocumentView {
  id: string;
  objectKey: string;
  mimeType: string;
  fileExtension: string;
  sizeBytes: number;
  uploadStatus: StorageUploadStatus;
  uploadedAt: Date | null;
  createdAt: Date;
  documentRecord: {
    id: string;
    documentType: DocumentType;
    status: WorkflowVerificationStatus;
    rejectionReason: string | null;
  } | null;
}

export interface VerificationCaseView {
  id: string;
  ownerType: DocumentOwnerType;
  driverProfileId: string | null;
  agencyId: string | null;
  vehicleId: string | null;
  status: WorkflowVerificationStatus;
  submittedByUserId: string | null;
  submittedAt: Date | null;
  reviewerId: string | null;
  reviewedAt: Date | null;
  rejectionReason: string | null;
  resubmissionNotes: string | null;
  documents: Array<{
    id: string;
    documentType: DocumentType;
    storageObjectId: string;
    status: WorkflowVerificationStatus;
    expiresAt: Date | null;
    rejectionReason: string | null;
    createdAt: Date;
  }>;
  reviewHistory: Array<{
    id: string;
    fromStatus: WorkflowVerificationStatus;
    toStatus: WorkflowVerificationStatus;
    actorUserId: string;
    reason: string | null;
    notes: string | null;
    createdAt: Date;
  }>;
}
