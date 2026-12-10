-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'DEACTIVATED', 'SUSPENDED', 'PENDING_DELETION', 'DELETED');

-- CreateEnum
CREATE TYPE "DriverCategory" AS ENUM ('INDIVIDUAL', 'AGENCY');

-- CreateEnum
CREATE TYPE "DriverOnboardingStatus" AS ENUM ('NOT_STARTED', 'PROFILE_COMPLETED', 'DOCUMENTS_SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "AgencyOperationalStatus" AS ENUM ('INACTIVE', 'ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "WorkflowVerificationStatus" AS ENUM ('NOT_SUBMITTED', 'PENDING_REVIEW', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'RESUBMISSION_REQUIRED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "DocumentOwnerType" AS ENUM ('DRIVER', 'AGENCY', 'VEHICLE');

-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('IDENTITY_CARD', 'DRIVING_LICENCE', 'DRIVER_BADGE', 'BUSINESS_REGISTRATION', 'AGENCY_IDENTITY', 'AUTHORIZED_REP_ID', 'VEHICLE_RC', 'VEHICLE_INSURANCE', 'VEHICLE_PERMIT', 'VEHICLE_FITNESS');

-- CreateEnum
CREATE TYPE "StorageUploadStatus" AS ENUM ('PENDING_UPLOAD', 'UPLOADED', 'DELETED');

-- CreateEnum
CREATE TYPE "VehicleCategory" AS ENUM ('HATCHBACK', 'SEDAN', 'SUV', 'MUV', 'MINIBUS', 'BUS');

-- CreateEnum
CREATE TYPE "FuelType" AS ENUM ('PETROL', 'DIESEL', 'CNG', 'ELECTRIC', 'HYBRID');

-- CreateEnum
CREATE TYPE "VehicleOperationalStatus" AS ENUM ('INACTIVE', 'ACTIVE', 'MAINTENANCE', 'SUSPENDED');

-- AlterEnum
ALTER TYPE "InvitationStatus" ADD VALUE 'REJECTED';

-- AlterTable
ALTER TABLE "agencies" ADD COLUMN     "addressLine1" TEXT,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "contactPhone" TEXT,
ADD COLUMN     "country" TEXT NOT NULL DEFAULT 'IN',
ADD COLUMN     "displayName" TEXT,
ADD COLUMN     "legalName" TEXT,
ADD COLUMN     "operationalStatus" "AgencyOperationalStatus" NOT NULL DEFAULT 'INACTIVE',
ADD COLUMN     "ownerId" UUID,
ADD COLUMN     "postalCode" TEXT,
ADD COLUMN     "state" TEXT,
ADD COLUMN     "workflowStatus" "WorkflowVerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED';

-- AlterTable
ALTER TABLE "agency_drivers" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "onboardingStatus" "DriverOnboardingStatus" NOT NULL DEFAULT 'NOT_STARTED',
ADD COLUMN     "rejectionReason" TEXT,
ADD COLUMN     "suspendedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "agency_invitations" ADD COLUMN     "acceptedAt" TIMESTAMP(3),
ADD COLUMN     "acceptedByUserId" UUID,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "invitedByUserId" UUID,
ADD COLUMN     "lastSentAt" TIMESTAMP(3),
ADD COLUMN     "rejectedAt" TIMESTAMP(3),
ADD COLUMN     "resendCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "revokedAt" TIMESTAMP(3),
ADD COLUMN     "targetRole" "AgencyRole" NOT NULL DEFAULT 'AGENCY_DRIVER';

-- AlterTable
ALTER TABLE "agency_memberships" ADD COLUMN     "invitationId" UUID,
ADD COLUMN     "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "revocationReason" TEXT,
ADD COLUMN     "revokedAt" TIMESTAMP(3),
ADD COLUMN     "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "driver_profiles" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "driverCategory" "DriverCategory" NOT NULL DEFAULT 'INDIVIDUAL',
ADD COLUMN     "isAvailable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "licenceExpiresAt" TIMESTAMP(3),
ADD COLUMN     "licenceReference" TEXT,
ADD COLUMN     "onboardingStatus" "DriverOnboardingStatus" NOT NULL DEFAULT 'NOT_STARTED',
ADD COLUMN     "profilePhotoObjectKey" TEXT,
ADD COLUMN     "rejectionReason" TEXT,
ADD COLUMN     "workflowStatus" "WorkflowVerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED';

-- AlterTable
ALTER TABLE "passenger_profiles" ADD COLUMN     "isProfileCompleted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "preferences" JSONB,
ADD COLUMN     "profilePhotoObjectKey" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "accountStatus" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "deactivatedAt" TIMESTAMP(3),
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletionRequestedAt" TIMESTAMP(3),
ADD COLUMN     "isPlatformReviewer" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "storage_objects" (
    "id" UUID NOT NULL,
    "objectKey" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "ownerUserId" UUID NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileExtension" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "checksumSha256" TEXT,
    "uploadStatus" "StorageUploadStatus" NOT NULL DEFAULT 'PENDING_UPLOAD',
    "uploadedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "storage_objects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_cases" (
    "id" UUID NOT NULL,
    "ownerType" "DocumentOwnerType" NOT NULL,
    "driverProfileId" UUID,
    "agencyId" UUID,
    "vehicleId" UUID,
    "status" "WorkflowVerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
    "submittedByUserId" UUID,
    "submittedAt" TIMESTAMP(3),
    "reviewerId" UUID,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "resubmissionNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "verification_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_records" (
    "id" UUID NOT NULL,
    "verificationCaseId" UUID,
    "ownerType" "DocumentOwnerType" NOT NULL,
    "ownerUserId" UUID NOT NULL,
    "agencyId" UUID,
    "vehicleId" UUID,
    "documentType" "DocumentType" NOT NULL,
    "storageObjectId" UUID NOT NULL,
    "documentNumberHash" TEXT,
    "expiresAt" TIMESTAMP(3),
    "status" "WorkflowVerificationStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "document_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_review_history" (
    "id" UUID NOT NULL,
    "verificationCaseId" UUID NOT NULL,
    "fromStatus" "WorkflowVerificationStatus" NOT NULL,
    "toStatus" "WorkflowVerificationStatus" NOT NULL,
    "actorUserId" UUID NOT NULL,
    "reason" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_review_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL,
    "agencyId" UUID,
    "ownerDriverProfileId" UUID,
    "registrationNumber" TEXT NOT NULL,
    "category" "VehicleCategory" NOT NULL,
    "manufacturer" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "manufacturingYear" INTEGER NOT NULL,
    "seatingCapacity" INTEGER NOT NULL,
    "fuelType" "FuelType" NOT NULL,
    "verificationStatus" "WorkflowVerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
    "operationalStatus" "VehicleOperationalStatus" NOT NULL DEFAULT 'INACTIVE',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_assignments" (
    "id" UUID NOT NULL,
    "vehicleId" UUID NOT NULL,
    "driverProfileId" UUID NOT NULL,
    "agencyId" UUID,
    "assignedByUserId" UUID NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unassignedAt" TIMESTAMP(3),
    "unassignmentReason" TEXT,

    CONSTRAINT "vehicle_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "storage_objects_objectKey_key" ON "storage_objects"("objectKey");

-- CreateIndex
CREATE INDEX "storage_objects_ownerUserId_uploadStatus_idx" ON "storage_objects"("ownerUserId", "uploadStatus");

-- CreateIndex
CREATE INDEX "storage_objects_uploadStatus_createdAt_idx" ON "storage_objects"("uploadStatus", "createdAt");

-- CreateIndex
CREATE INDEX "verification_cases_ownerType_status_idx" ON "verification_cases"("ownerType", "status");

-- CreateIndex
CREATE INDEX "verification_cases_driverProfileId_idx" ON "verification_cases"("driverProfileId");

-- CreateIndex
CREATE INDEX "verification_cases_agencyId_idx" ON "verification_cases"("agencyId");

-- CreateIndex
CREATE INDEX "verification_cases_vehicleId_idx" ON "verification_cases"("vehicleId");

-- CreateIndex
CREATE UNIQUE INDEX "document_records_storageObjectId_key" ON "document_records"("storageObjectId");

-- CreateIndex
CREATE INDEX "document_records_ownerUserId_ownerType_idx" ON "document_records"("ownerUserId", "ownerType");

-- CreateIndex
CREATE INDEX "document_records_verificationCaseId_idx" ON "document_records"("verificationCaseId");

-- CreateIndex
CREATE INDEX "document_records_agencyId_idx" ON "document_records"("agencyId");

-- CreateIndex
CREATE INDEX "document_records_vehicleId_idx" ON "document_records"("vehicleId");

-- CreateIndex
CREATE INDEX "verification_review_history_verificationCaseId_createdAt_idx" ON "verification_review_history"("verificationCaseId", "createdAt");

-- CreateIndex
CREATE INDEX "vehicles_agencyId_idx" ON "vehicles"("agencyId");

-- CreateIndex
CREATE INDEX "vehicles_ownerDriverProfileId_idx" ON "vehicles"("ownerDriverProfileId");

-- CreateIndex
CREATE INDEX "vehicles_registrationNumber_idx" ON "vehicles"("registrationNumber");

-- CreateIndex
CREATE INDEX "vehicles_verificationStatus_idx" ON "vehicles"("verificationStatus");

-- CreateIndex
CREATE INDEX "vehicle_assignments_vehicleId_isActive_idx" ON "vehicle_assignments"("vehicleId", "isActive");

-- CreateIndex
CREATE INDEX "vehicle_assignments_driverProfileId_isActive_idx" ON "vehicle_assignments"("driverProfileId", "isActive");

-- CreateIndex
CREATE INDEX "vehicle_assignments_agencyId_idx" ON "vehicle_assignments"("agencyId");

-- CreateIndex
CREATE INDEX "agencies_ownerId_idx" ON "agencies"("ownerId");

-- CreateIndex
CREATE INDEX "agencies_workflowStatus_idx" ON "agencies"("workflowStatus");

-- CreateIndex
CREATE INDEX "agency_drivers_agencyId_approvalStatus_idx" ON "agency_drivers"("agencyId", "approvalStatus");

-- CreateIndex
CREATE INDEX "agency_invitations_status_expiresAt_idx" ON "agency_invitations"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "agency_memberships_agencyId_status_idx" ON "agency_memberships"("agencyId", "status");

-- CreateIndex
CREATE INDEX "driver_profiles_workflowStatus_idx" ON "driver_profiles"("workflowStatus");

-- CreateIndex
CREATE INDEX "driver_profiles_onboardingStatus_idx" ON "driver_profiles"("onboardingStatus");

-- CreateIndex
CREATE INDEX "users_accountStatus_idx" ON "users"("accountStatus");

-- AddForeignKey
ALTER TABLE "agencies" ADD CONSTRAINT "agencies_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_memberships" ADD CONSTRAINT "agency_memberships_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "agency_invitations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "storage_objects" ADD CONSTRAINT "storage_objects_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_cases" ADD CONSTRAINT "verification_cases_driverProfileId_fkey" FOREIGN KEY ("driverProfileId") REFERENCES "driver_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_cases" ADD CONSTRAINT "verification_cases_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_cases" ADD CONSTRAINT "verification_cases_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_cases" ADD CONSTRAINT "verification_cases_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_records" ADD CONSTRAINT "document_records_verificationCaseId_fkey" FOREIGN KEY ("verificationCaseId") REFERENCES "verification_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_records" ADD CONSTRAINT "document_records_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_records" ADD CONSTRAINT "document_records_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_records" ADD CONSTRAINT "document_records_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_records" ADD CONSTRAINT "document_records_storageObjectId_fkey" FOREIGN KEY ("storageObjectId") REFERENCES "storage_objects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_review_history" ADD CONSTRAINT "verification_review_history_verificationCaseId_fkey" FOREIGN KEY ("verificationCaseId") REFERENCES "verification_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_review_history" ADD CONSTRAINT "verification_review_history_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_ownerDriverProfileId_fkey" FOREIGN KEY ("ownerDriverProfileId") REFERENCES "driver_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_assignments" ADD CONSTRAINT "vehicle_assignments_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_assignments" ADD CONSTRAINT "vehicle_assignments_driverProfileId_fkey" FOREIGN KEY ("driverProfileId") REFERENCES "driver_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_assignments" ADD CONSTRAINT "vehicle_assignments_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_assignments" ADD CONSTRAINT "vehicle_assignments_assignedByUserId_fkey" FOREIGN KEY ("assignedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Partial unique indexes for race-condition & duplicate prevention
CREATE UNIQUE INDEX "uniq_pending_agency_invitation_phone"
  ON "agency_invitations" ("agencyId", "phoneNumber")
  WHERE "status" = 'PENDING';

CREATE UNIQUE INDEX "uniq_active_vehicle_registration"
  ON "vehicles" ("registrationNumber")
  WHERE "isActive" = true;

CREATE UNIQUE INDEX "uniq_active_vehicle_assignment"
  ON "vehicle_assignments" ("vehicleId")
  WHERE "isActive" = true;
