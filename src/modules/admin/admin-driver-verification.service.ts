import { prisma } from '../../config/database.js';
import {
  DocumentOwnerType,
  type DocumentType,
  type DriverCategory,
  StorageUploadStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import {
  REQUIRED_DRIVER_APPROVAL_DOCUMENT_TYPES,
  verificationService,
} from '../verification/verification.service.js';
import type { AdminActor } from './admin.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AdminDriverVerificationListQuery {
  page: number;
  limit: number;
  search?: string;
  status?: WorkflowVerificationStatus;
  driverType?: DriverCategory;
  sortOrder?: 'asc' | 'desc';
}

export interface DocumentSubmissionSummary {
  submittedCount: number;
  requiredCount: number;
  missingCount: number;
  rejectedCount: number;
  resubmissionCount: number;
  uploadedTypes: DocumentType[];
  missingRequiredTypes: DocumentType[];
}

export function maskPhoneNumber(phone: string | null | undefined): string | null {
  if (!phone) {
    return null;
  }
  const trimmed = phone.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.length <= 4) {
    return `***${trimmed}`;
  }
  const visibleTail = trimmed.slice(-4);
  if (trimmed.startsWith('+') && trimmed.length > 7) {
    const countryPrefix = trimmed.slice(0, 3);
    return `${countryPrefix}******${visibleTail}`;
  }
  return `******${visibleTail}`;
}

export function summarizeCaseDocuments(
  documents: ReadonlyArray<{
    documentType: DocumentType;
    status: WorkflowVerificationStatus;
    createdAt: Date;
    storageObject: { uploadStatus: StorageUploadStatus };
  }>,
): DocumentSubmissionSummary {
  const latestByType = new Map<
    DocumentType,
    {
      documentType: DocumentType;
      status: WorkflowVerificationStatus;
      createdAt: Date;
      uploadStatus: StorageUploadStatus;
    }
  >();

  for (const doc of documents) {
    const existing = latestByType.get(doc.documentType);
    if (!existing || doc.createdAt.getTime() > existing.createdAt.getTime()) {
      latestByType.set(doc.documentType, {
        documentType: doc.documentType,
        status: doc.status,
        createdAt: doc.createdAt,
        uploadStatus: doc.storageObject.uploadStatus,
      });
    }
  }

  const latestDocs = [...latestByType.values()];
  const uploadedTypes = latestDocs
    .filter((doc) => doc.uploadStatus === StorageUploadStatus.UPLOADED)
    .map((doc) => doc.documentType);
  const uploadedSet = new Set(uploadedTypes);

  const missingRequiredTypes = REQUIRED_DRIVER_APPROVAL_DOCUMENT_TYPES.filter(
    (docType) => !uploadedSet.has(docType),
  );

  const rejectedCount = latestDocs.filter(
    (doc) =>
      doc.status === WorkflowVerificationStatus.REJECTED ||
      doc.status === WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
  ).length;

  const resubmissionCount = latestDocs.filter(
    (doc) => doc.status === WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
  ).length;

  return {
    submittedCount: uploadedTypes.length,
    requiredCount: REQUIRED_DRIVER_APPROVAL_DOCUMENT_TYPES.length,
    missingCount: missingRequiredTypes.length,
    rejectedCount,
    resubmissionCount,
    uploadedTypes,
    missingRequiredTypes,
  };
}

function submittedDriverBaseWhere() {
  return {
    AND: [
      { user: { deletedAt: null } },
      { verificationCases: { some: { ownerType: DocumentOwnerType.DRIVER } } },
      { workflowStatus: { not: WorkflowVerificationStatus.NOT_SUBMITTED } },
    ],
  };
}

export class AdminDriverVerificationService {
  async getSummary() {
    const baseWhere = submittedDriverBaseWhere();
    const [
      totalApplications,
      pendingReview,
      underReview,
      approved,
      rejected,
      resubmissionRequested,
      suspended,
    ] = await Promise.all([
      prisma.driverProfile.count({ where: baseWhere }),
      prisma.driverProfile.count({
        where: { AND: [baseWhere, { workflowStatus: WorkflowVerificationStatus.PENDING_REVIEW }] },
      }),
      prisma.driverProfile.count({
        where: { AND: [baseWhere, { workflowStatus: WorkflowVerificationStatus.UNDER_REVIEW }] },
      }),
      prisma.driverProfile.count({
        where: { AND: [baseWhere, { workflowStatus: WorkflowVerificationStatus.APPROVED }] },
      }),
      prisma.driverProfile.count({
        where: { AND: [baseWhere, { workflowStatus: WorkflowVerificationStatus.REJECTED }] },
      }),
      prisma.driverProfile.count({
        where: {
          AND: [baseWhere, { workflowStatus: WorkflowVerificationStatus.RESUBMISSION_REQUIRED }],
        },
      }),
      prisma.driverProfile.count({
        where: { AND: [baseWhere, { workflowStatus: WorkflowVerificationStatus.SUSPENDED }] },
      }),
    ]);

    return {
      totalApplications,
      pendingReview,
      underReview,
      approved,
      rejected,
      resubmissionRequested,
      suspended,
    };
  }

  async listDriverVerifications(query: AdminDriverVerificationListQuery) {
    const search = query.search?.trim();
    const sortOrder = query.sortOrder ?? 'desc';

    const where = {
      AND: [
        submittedDriverBaseWhere(),
        ...(query.status ? [{ workflowStatus: query.status }] : []),
        ...(query.driverType ? [{ driverCategory: query.driverType }] : []),
        ...(search
          ? [
              {
                OR: [
                  ...(UUID_REGEX.test(search) ? [{ id: search }, { userId: search }] : []),
                  { user: { name: { contains: search, mode: 'insensitive' as const } } },
                  { user: { email: { contains: search, mode: 'insensitive' as const } } },
                ],
              },
            ]
          : []),
      ],
    };

    const [rows, total, summary] = await Promise.all([
      prisma.driverProfile.findMany({
        where,
        orderBy: [{ createdAt: sortOrder }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          userId: true,
          driverCategory: true,
          profilePhotoObjectKey: true,
          verificationStatus: true,
          workflowStatus: true,
          onboardingStatus: true,
          isPlatformApproved: true,
          rejectionReason: true,
          approvedAt: true,
          createdAt: true,
          updatedAt: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              phoneNumber: true,
              image: true,
              accountStatus: true,
              isActive: true,
            },
          },
          agencyAssociations: {
            where: { isActive: true },
            orderBy: { joinedAt: 'desc' },
            take: 1,
            select: {
              agencyId: true,
              approvalStatus: true,
              onboardingStatus: true,
              canPublishJourneys: true,
              agency: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
          verificationCases: {
            where: { ownerType: DocumentOwnerType.DRIVER },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              status: true,
              submittedAt: true,
              reviewedAt: true,
              documents: {
                select: {
                  documentType: true,
                  status: true,
                  createdAt: true,
                  storageObject: {
                    select: {
                      uploadStatus: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
      prisma.driverProfile.count({ where }),
      this.getSummary(),
    ]);

    const items = rows.map((row) => {
      const activeCase = row.verificationCases[0] ?? null;
      const primaryAgency = row.agencyAssociations[0] ?? null;
      const docSummary = summarizeCaseDocuments(activeCase?.documents ?? []);

      return {
        driverProfileId: row.id,
        userId: row.userId,
        caseId: activeCase?.id ?? null,
        fullName: row.user.name,
        email: row.user.email,
        maskedPhoneNumber: maskPhoneNumber(row.user.phoneNumber),
        profileImage: row.user.image ?? row.profilePhotoObjectKey,
        driverType: row.driverCategory,
        agencyId: primaryAgency?.agencyId ?? null,
        agencyName: primaryAgency?.agency.name ?? null,
        agencyApprovalStatus: primaryAgency?.approvalStatus ?? null,
        submittedAt: (activeCase?.submittedAt ?? row.createdAt).toISOString(),
        reviewedAt: activeCase?.reviewedAt?.toISOString() ?? null,
        workflowStatus: row.workflowStatus,
        onboardingStatus: row.onboardingStatus,
        verificationStatus: row.verificationStatus,
        isPlatformApproved: row.isPlatformApproved,
        accountStatus: row.user.accountStatus,
        isUserActive: row.user.isActive,
        documentSummary: docSummary,
      };
    });

    items.sort((a, b) => {
      const diff = new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime();
      return sortOrder === 'asc' ? diff : -diff;
    });

    return { items, total, summary };
  }

  async getDriverVerificationDetail(driverProfileId: string) {
    const driver = await prisma.driverProfile.findUnique({
      where: { id: driverProfileId },
      select: {
        id: true,
        userId: true,
        driverCategory: true,
        profilePhotoObjectKey: true,
        verificationStatus: true,
        workflowStatus: true,
        onboardingStatus: true,
        licenceReference: true,
        licenceExpiresAt: true,
        isPlatformApproved: true,
        approvedAt: true,
        rejectionReason: true,
        isAvailable: true,
        createdAt: true,
        updatedAt: true,
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            emailVerified: true,
            phoneNumber: true,
            phoneNumberVerified: true,
            image: true,
            globalRole: true,
            accountStatus: true,
            isActive: true,
            createdAt: true,
          },
        },
        agencyAssociations: {
          orderBy: { joinedAt: 'desc' },
          select: {
            id: true,
            agencyId: true,
            approvalStatus: true,
            onboardingStatus: true,
            canPublishJourneys: true,
            rejectionReason: true,
            approvedAt: true,
            suspendedAt: true,
            joinedAt: true,
            isActive: true,
            agency: {
              select: {
                id: true,
                name: true,
                slug: true,
                verificationStatus: true,
                operationalStatus: true,
              },
            },
          },
        },
        verificationCases: {
          where: { ownerType: DocumentOwnerType.DRIVER },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            id: true,
            ownerType: true,
            status: true,
            submittedByUserId: true,
            submittedAt: true,
            reviewerId: true,
            reviewedAt: true,
            rejectionReason: true,
            resubmissionNotes: true,
            createdAt: true,
            updatedAt: true,
            documents: {
              orderBy: { createdAt: 'desc' },
              select: {
                id: true,
                documentType: true,
                storageObjectId: true,
                status: true,
                expiresAt: true,
                rejectionReason: true,
                createdAt: true,
                updatedAt: true,
                storageObject: {
                  select: {
                    mimeType: true,
                    fileExtension: true,
                    sizeBytes: true,
                    uploadStatus: true,
                    uploadedAt: true,
                  },
                },
              },
            },
            reviewHistory: {
              orderBy: { createdAt: 'desc' },
              select: {
                id: true,
                fromStatus: true,
                toStatus: true,
                actorUserId: true,
                reason: true,
                notes: true,
                createdAt: true,
                actor: {
                  select: {
                    id: true,
                    name: true,
                    email: true,
                  },
                },
              },
            },
          },
        },
        ownedVehicles: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            registrationNumber: true,
            category: true,
            manufacturer: true,
            model: true,
            manufacturingYear: true,
            seatingCapacity: true,
            fuelType: true,
            verificationStatus: true,
            operationalStatus: true,
            agencyId: true,
            documents: {
              orderBy: { createdAt: 'desc' },
              select: {
                id: true,
                documentType: true,
                storageObjectId: true,
                status: true,
                expiresAt: true,
                rejectionReason: true,
                createdAt: true,
                storageObject: {
                  select: {
                    mimeType: true,
                    fileExtension: true,
                    sizeBytes: true,
                    uploadStatus: true,
                    uploadedAt: true,
                  },
                },
              },
            },
          },
        },
        vehicleAssignments: {
          where: { isActive: true },
          orderBy: { assignedAt: 'desc' },
          select: {
            assignedAt: true,
            vehicle: {
              select: {
                id: true,
                registrationNumber: true,
                category: true,
                manufacturer: true,
                model: true,
                manufacturingYear: true,
                seatingCapacity: true,
                fuelType: true,
                verificationStatus: true,
                operationalStatus: true,
                agencyId: true,
                documents: {
                  orderBy: { createdAt: 'desc' },
                  select: {
                    id: true,
                    documentType: true,
                    storageObjectId: true,
                    status: true,
                    expiresAt: true,
                    rejectionReason: true,
                    createdAt: true,
                    storageObject: {
                      select: {
                        mimeType: true,
                        fileExtension: true,
                        sizeBytes: true,
                        uploadStatus: true,
                        uploadedAt: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!driver) {
      throw new NotFoundError('Driver profile not found', 'DRIVER_PROFILE_NOT_FOUND');
    }

    const activeCase = driver.verificationCases[0] ?? null;
    if (!activeCase && driver.workflowStatus === WorkflowVerificationStatus.NOT_SUBMITTED) {
      throw new NotFoundError(
        'Driver has not submitted a verification application',
        'VERIFICATION_CASE_NOT_FOUND',
      );
    }

    const seenVehicleIds = new Set<string>();
    const vehicles = [
      ...driver.ownedVehicles.map((v) => ({ ...v, relationship: 'OWNED' as const })),
      ...driver.vehicleAssignments.map((a) => ({
        ...a.vehicle,
        relationship: 'ASSIGNED' as const,
      })),
    ]
      .filter((v) => {
        if (seenVehicleIds.has(v.id)) return false;
        seenVehicleIds.add(v.id);
        return true;
      })
      .map((vehicle) => ({
        id: vehicle.id,
        relationship: vehicle.relationship,
        registrationNumber: vehicle.registrationNumber,
        category: vehicle.category,
        manufacturer: vehicle.manufacturer,
        model: vehicle.model,
        manufacturingYear: vehicle.manufacturingYear,
        seatingCapacity: vehicle.seatingCapacity,
        fuelType: vehicle.fuelType,
        verificationStatus: vehicle.verificationStatus,
        operationalStatus: vehicle.operationalStatus,
        agencyId: vehicle.agencyId,
        documents: vehicle.documents.map((doc) => ({
          id: doc.id,
          documentType: doc.documentType,
          storageObjectId: doc.storageObjectId,
          status: doc.status,
          expiresAt: doc.expiresAt?.toISOString() ?? null,
          rejectionReason: doc.rejectionReason,
          mimeType: doc.storageObject.mimeType,
          fileExtension: doc.storageObject.fileExtension,
          sizeBytes: doc.storageObject.sizeBytes,
          uploadStatus: doc.storageObject.uploadStatus,
          uploadedAt: doc.storageObject.uploadedAt?.toISOString() ?? null,
          createdAt: doc.createdAt.toISOString(),
        })),
      }));

    const docSummary = summarizeCaseDocuments(activeCase?.documents ?? []);

    return {
      driverProfileId: driver.id,
      userId: driver.userId,
      fullName: driver.user.name,
      email: driver.user.email,
      emailVerified: driver.user.emailVerified,
      maskedPhoneNumber: maskPhoneNumber(driver.user.phoneNumber),
      phoneNumberVerified: driver.user.phoneNumberVerified,
      profileImage: driver.user.image ?? driver.profilePhotoObjectKey,
      globalRole: driver.user.globalRole,
      accountStatus: driver.user.accountStatus,
      isUserActive: driver.user.isActive,
      driverType: driver.driverCategory,
      licenceReference: driver.licenceReference,
      licenceExpiresAt: driver.licenceExpiresAt?.toISOString() ?? null,
      verificationStatus: driver.verificationStatus,
      workflowStatus: driver.workflowStatus,
      onboardingStatus: driver.onboardingStatus,
      isPlatformApproved: driver.isPlatformApproved,
      approvedAt: driver.approvedAt?.toISOString() ?? null,
      rejectionReason: driver.rejectionReason,
      isAvailable: driver.isAvailable,
      createdAt: driver.createdAt.toISOString(),
      updatedAt: driver.updatedAt.toISOString(),
      agencyAssociations: driver.agencyAssociations.map((assoc) => ({
        id: assoc.id,
        agencyId: assoc.agencyId,
        agencyName: assoc.agency.name,
        agencySlug: assoc.agency.slug,
        agencyVerificationStatus: assoc.agency.verificationStatus,
        agencyOperationalStatus: assoc.agency.operationalStatus,
        approvalStatus: assoc.approvalStatus,
        onboardingStatus: assoc.onboardingStatus,
        canPublishJourneys: assoc.canPublishJourneys,
        rejectionReason: assoc.rejectionReason,
        approvedAt: assoc.approvedAt?.toISOString() ?? null,
        suspendedAt: assoc.suspendedAt?.toISOString() ?? null,
        joinedAt: assoc.joinedAt?.toISOString() ?? null,
        isActive: assoc.isActive,
      })),
      verificationCase: activeCase
        ? {
            id: activeCase.id,
            ownerType: activeCase.ownerType,
            status: activeCase.status,
            submittedByUserId: activeCase.submittedByUserId,
            submittedAt: activeCase.submittedAt?.toISOString() ?? null,
            reviewerId: activeCase.reviewerId,
            reviewedAt: activeCase.reviewedAt?.toISOString() ?? null,
            rejectionReason: activeCase.rejectionReason,
            resubmissionNotes: activeCase.resubmissionNotes,
            createdAt: activeCase.createdAt.toISOString(),
            updatedAt: activeCase.updatedAt.toISOString(),
          }
        : null,
      documentSummary: docSummary,
      documents:
        activeCase?.documents.map((doc) => ({
          id: doc.id,
          documentType: doc.documentType,
          storageObjectId: doc.storageObjectId,
          status: doc.status,
          expiresAt: doc.expiresAt?.toISOString() ?? null,
          rejectionReason: doc.rejectionReason,
          mimeType: doc.storageObject.mimeType,
          fileExtension: doc.storageObject.fileExtension,
          sizeBytes: doc.storageObject.sizeBytes,
          uploadStatus: doc.storageObject.uploadStatus,
          uploadedAt: doc.storageObject.uploadedAt?.toISOString() ?? null,
          createdAt: doc.createdAt.toISOString(),
          updatedAt: doc.updatedAt.toISOString(),
        })) ?? [],
      vehicles,
      reviewHistory:
        activeCase?.reviewHistory.map((item) => ({
          id: item.id,
          fromStatus: item.fromStatus,
          toStatus: item.toStatus,
          actorUserId: item.actorUserId,
          actorName: item.actor.name,
          actorEmail: item.actor.email,
          reason: item.reason,
          notes: item.notes,
          createdAt: item.createdAt.toISOString(),
        })) ?? [],
    };
  }

  private async resolveLatestDriverCaseId(driverProfileId: string): Promise<string> {
    const verificationCase = await prisma.verificationCase.findFirst({
      where: {
        ownerType: DocumentOwnerType.DRIVER,
        driverProfileId,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });

    if (!verificationCase) {
      throw new NotFoundError(
        'No verification case found for this driver profile',
        'VERIFICATION_CASE_NOT_FOUND',
      );
    }

    return verificationCase.id;
  }

  async transitionByDriverProfile(params: {
    actor: AdminActor;
    driverProfileId: string;
    targetStatus: WorkflowVerificationStatus;
    reason?: string;
    notes?: string;
    documentIds?: string[];
  }) {
    const caseId = await this.resolveLatestDriverCaseId(params.driverProfileId);
    return verificationService.transitionVerification({
      caseId,
      targetStatus: params.targetStatus,
      reviewerUserId: params.actor.userId,
      actorRole: params.actor.actorRole,
      ...(params.reason ? { reason: params.reason } : {}),
      ...(params.notes ? { notes: params.notes } : {}),
      ...(params.documentIds && params.documentIds.length > 0
        ? { documentIds: params.documentIds }
        : {}),
      ...(params.actor.requestId ? { requestId: params.actor.requestId } : {}),
      ...(params.actor.ipAddress ? { ipAddress: params.actor.ipAddress } : {}),
    });
  }
}

export const adminDriverVerificationService = new AdminDriverVerificationService();
