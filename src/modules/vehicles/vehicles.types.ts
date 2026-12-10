import type {
  DocumentType,
  FuelType,
  VehicleCategory,
  VehicleOperationalStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';

export interface VehicleAssignmentView {
  id: string;
  vehicleId: string;
  driverProfileId: string;
  agencyId: string | null;
  assignedByUserId: string;
  isActive: boolean;
  assignedAt: Date;
  unassignedAt: Date | null;
  unassignmentReason: string | null;
}

export interface VehicleDocumentView {
  id: string;
  documentType: DocumentType;
  storageObjectId: string;
  expiresAt: Date | null;
  status: WorkflowVerificationStatus;
  rejectionReason: string | null;
  createdAt: Date;
}

export interface VehicleView {
  id: string;
  agencyId: string | null;
  ownerDriverProfileId: string | null;
  registrationNumber: string;
  category: VehicleCategory;
  manufacturer: string;
  model: string;
  manufacturingYear: number;
  seatingCapacity: number;
  fuelType: FuelType;
  verificationStatus: WorkflowVerificationStatus;
  operationalStatus: VehicleOperationalStatus;
  isActive: boolean;
  activeAssignment: VehicleAssignmentView | null;
  documents: VehicleDocumentView[];
  createdAt: Date;
  updatedAt: Date;
}
