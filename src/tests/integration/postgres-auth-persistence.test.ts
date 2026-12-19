import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/database.js';
import {
  DocumentOwnerType,
  DocumentType,
  DriverCategory,
  DriverOnboardingStatus,
  GlobalRole,
  StorageUploadStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { processDocumentCleanupJob } from '../../jobs/workers/phase2-workers.js';
import { prismaDriversRepository } from '../../modules/drivers/drivers.repository.js';
import { DriversService } from '../../modules/drivers/drivers.service.js';
import { PassengersService } from '../../modules/passengers/passengers.service.js';
import {
  DocumentsService,
  prismaDocumentsRepository,
} from '../../modules/verification/documents.service.js';
import type { StorageProvider } from '../../providers/storage/storage.provider.js';

const runPostgis = process.env['RUN_POSTGIS_TESTS'] === 'true';

describe.skipIf(!runPostgis)(
  'Real PostgreSQL Auth, Profile Restoration, Anti-Downgrade & Storage Persistence',
  () => {
    const suffix = Date.now();
    const createdUserIds: string[] = [];
    const createdStorageIds: string[] = [];
    const createdDriverProfileIds: string[] = [];

    const driversService = new DriversService();
    const passengersService = new PassengersService();

    const stubStorage: StorageProvider = {
      name: 'supabase',
      uploadObject: ({ key }) => Promise.resolve({ key }),
      downloadObject: () =>
        Promise.resolve({
          body: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
          contentType: 'image/png',
          contentLength: 4,
        }),
      deleteObject: () => Promise.resolve(undefined),
      objectExists: () => Promise.resolve(true),
      getObjectMetadata: (key) =>
        Promise.resolve({
          key,
          contentLength: 1024,
          contentType: 'image/png',
        }),
      readObjectHeader: () => Promise.resolve(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
      createPresignedUploadUrl: ({ key, expiresInSeconds }) =>
        Promise.resolve({
          url: `https://storage.ishaara.test/upload/${encodeURIComponent(key)}`,
          key,
          expiresInSeconds,
        }),
      createPresignedDownloadUrl: ({ key, expiresInSeconds }) =>
        Promise.resolve({
          url: `https://storage.ishaara.test/download/${encodeURIComponent(key)}`,
          key,
          expiresInSeconds,
        }),
    };
    const documentsService = new DocumentsService(prismaDocumentsRepository, () => stubStorage);

    afterAll(async () => {
      try {
        if (createdDriverProfileIds.length > 0) {
          await prisma.documentRecord.deleteMany({
            where: { verificationCase: { driverProfileId: { in: createdDriverProfileIds } } },
          });
          await prisma.verificationCase.deleteMany({
            where: { driverProfileId: { in: createdDriverProfileIds } },
          });
        }
        if (createdStorageIds.length > 0) {
          await prisma.storageObject.deleteMany({
            where: { id: { in: createdStorageIds } },
          });
        }
        if (createdUserIds.length > 0) {
          await prisma.auditLog.deleteMany({
            where: { actorId: { in: createdUserIds } },
          });
          await prisma.driverProfile.deleteMany({
            where: { userId: { in: createdUserIds } },
          });
          await prisma.passengerProfile.deleteMany({
            where: { userId: { in: createdUserIds } },
          });
          await prisma.user.deleteMany({
            where: { id: { in: createdUserIds } },
          });
        }
      } finally {
        await prisma.$disconnect();
      }
    });

    it('isolates student and approved driver accounts, preserves APPROVED driver status, and serializes concurrent submissions', async () => {
      const studentUser = await prisma.user.create({
        data: {
          name: 'Student Account',
          email: `student-persist-${suffix}@ishaara.test`,
          emailVerified: true,
          phoneNumber: `+9195${String(suffix).slice(-8)}`,
          phoneNumberVerified: true,
          globalRole: GlobalRole.PASSENGER,
        },
      });
      createdUserIds.push(studentUser.id);

      const completedStudent = await passengersService.updateMyProfile({
        userId: studentUser.id,
        input: {
          emergencyContactName: 'Guardian',
          emergencyContactPhone: '+919511112222',
          preferences: { campus: 'Main Campus', studentId: 'STU-991' },
        },
      });
      expect(completedStudent.isProfileCompleted).toBe(true);

      // Driver starts onboarding, uploads docs, and gets approved
      const driverUser = await prisma.user.create({
        data: {
          name: 'Approved Driver',
          email: `driver-persist-${suffix}@ishaara.test`,
          emailVerified: true,
          phoneNumber: `+9196${String(suffix).slice(-8)}`,
          phoneNumberVerified: true,
          globalRole: GlobalRole.INDIVIDUAL_DRIVER,
        },
      });
      createdUserIds.push(driverUser.id);

      const driverProfile = await driversService.onboardDriver({
        userId: driverUser.id,
        input: {
          driverCategory: DriverCategory.INDIVIDUAL,
          licenceReference: `DL-PERSIST-${suffix}`,
        },
      });
      createdDriverProfileIds.push(driverProfile.id);

      const uploadIds: string[] = [];
      for (const [idx, folder] of ['driving-license', 'driver-photo', 'identity-doc'].entries()) {
        const obj = await prisma.storageObject.create({
          data: {
            objectKey: `drivers/${driverProfile.id}/${folder}/doc-${idx}-${suffix}.png`,
            bucket: 'ishara2-private-files',
            ownerUserId: driverUser.id,
            mimeType: 'image/png',
            fileExtension: 'png',
            sizeBytes: 4096 + idx,
            uploadStatus: StorageUploadStatus.UPLOADED,
            uploadedAt: new Date(),
          },
        });
        createdStorageIds.push(obj.id);
        uploadIds.push(obj.id);
      }

      const [dlUploadId, badgeUploadId, idCardUploadId] = uploadIds;
      if (!dlUploadId || !badgeUploadId || !idCardUploadId) {
        throw new Error('Expected 3 uploaded storage IDs');
      }

      // Concurrent document submissions must serialize cleanly and create ONE VerificationCase
      await Promise.all([
        driversService.submitDriverDocument({
          userId: driverUser.id,
          input: { documentType: DocumentType.DRIVING_LICENCE, storageObjectId: dlUploadId },
        }),
        driversService.submitDriverDocument({
          userId: driverUser.id,
          input: { documentType: DocumentType.DRIVER_BADGE, storageObjectId: badgeUploadId },
        }),
        driversService.submitDriverDocument({
          userId: driverUser.id,
          input: { documentType: DocumentType.IDENTITY_CARD, storageObjectId: idCardUploadId },
        }),
      ]);

      const cases = await prisma.verificationCase.findMany({
        where: { driverProfileId: driverProfile.id, ownerType: DocumentOwnerType.DRIVER },
      });
      expect(cases).toHaveLength(1);
      const verificationCase = cases[0];
      if (!verificationCase) {
        throw new Error('Expected verification case');
      }

      // Platform admin approves the verification case & driver profile
      await prisma.$transaction([
        prisma.verificationCase.update({
          where: { id: verificationCase.id },
          data: { status: WorkflowVerificationStatus.APPROVED, reviewedAt: new Date() },
        }),
        prisma.driverProfile.update({
          where: { id: driverProfile.id },
          data: {
            isPlatformApproved: true,
            verificationStatus: VerificationStatus.VERIFIED,
            workflowStatus: WorkflowVerificationStatus.APPROVED,
            onboardingStatus: DriverOnboardingStatus.APPROVED,
            approvedAt: new Date(),
          },
        }),
      ]);

      // Anti-downgrade protections: re-calling onboardDriver() or submitDriverDocument() must NOT reset approval
      await expect(
        driversService.onboardDriver({
          userId: driverUser.id,
          input: {
            driverCategory: DriverCategory.AGENCY,
            licenceReference: 'TRY-CHANGE',
          },
        }),
      ).rejects.toMatchObject({ code: 'DRIVER_CATEGORY_LOCKED' });

      const reSaved = await driversService.onboardDriver({
        userId: driverUser.id,
        input: {
          driverCategory: DriverCategory.INDIVIDUAL,
          licenceReference: `DL-PERSIST-${suffix}`,
        },
      });
      expect(reSaved.isPlatformApproved).toBe(true);
      expect(reSaved.workflowStatus).toBe(WorkflowVerificationStatus.APPROVED);
      expect(reSaved.onboardingStatus).toBe(DriverOnboardingStatus.APPROVED);

      const extraUpload = await prisma.storageObject.create({
        data: {
          objectKey: `drivers/${driverProfile.id}/identity-doc/extra-${suffix}.png`,
          bucket: 'ishara2-private-files',
          ownerUserId: driverUser.id,
          mimeType: 'image/png',
          fileExtension: 'png',
          sizeBytes: 2048,
          uploadStatus: StorageUploadStatus.UPLOADED,
          uploadedAt: new Date(),
        },
      });
      createdStorageIds.push(extraUpload.id);

      await expect(
        driversService.submitDriverDocument({
          userId: driverUser.id,
          input: {
            documentType: DocumentType.IDENTITY_CARD,
            storageObjectId: extraUpload.id,
          },
        }),
      ).rejects.toMatchObject({ code: 'DRIVER_ALREADY_APPROVED' });

      // Reload & cross-account isolation checks
      const loadedStudentDriver = await prismaDriversRepository.findByUserId(studentUser.id);
      expect(loadedStudentDriver).toBeNull();

      const driverDocs = await documentsService.listMyUploadedDocuments({
        userId: driverUser.id,
        scope: 'drivers',
      });
      expect(driverDocs.some((doc) => doc.id === extraUpload.id)).toBe(true);

      const studentDocs = await documentsService.listMyUploadedDocuments({
        userId: studentUser.id,
        scope: 'drivers',
      });
      expect(studentDocs).toHaveLength(0);

      // Student cannot sign download URL for Driver's object
      await expect(
        documentsService.createAuthorizedDownloadUrl({
          actorUserId: studentUser.id,
          isPlatformReviewer: false,
          storageObjectId: dlUploadId,
        }),
      ).rejects.toMatchObject({ statusCode: 403 });

      // Driver can regenerate fresh signed URL
      const freshDownload = await documentsService.createAuthorizedDownloadUrl({
        actorUserId: driverUser.id,
        isPlatformReviewer: false,
        storageObjectId: dlUploadId,
      });
      expect(freshDownload.downloadUrl).toContain('https://storage.ishaara.test/download/');

      // Cleanup job must NOT delete linked document objects or recent UPLOADED drafts,
      // while deleting truly expired unlinked PENDING_UPLOAD objects (>24h).
      const linkedCleanup = await processDocumentCleanupJob({
        data: { storageObjectId: dlUploadId, objectKey: 'ignored' },
      } as never);
      expect(linkedCleanup.cleanedCount).toBe(0);

      const draftCleanup = await processDocumentCleanupJob({
        data: { storageObjectId: extraUpload.id, objectKey: extraUpload.objectKey },
      } as never);
      expect(draftCleanup.cleanedCount).toBe(0);

      const stalePending = await prisma.storageObject.create({
        data: {
          objectKey: `drivers/${driverProfile.id}/driver-photo/stale-${suffix}.png`,
          bucket: 'ishara2-private-files',
          ownerUserId: driverUser.id,
          mimeType: 'image/png',
          fileExtension: 'png',
          sizeBytes: 1024,
          uploadStatus: StorageUploadStatus.PENDING_UPLOAD,
          createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
        },
      });
      createdStorageIds.push(stalePending.id);

      const staleCleanup = await processDocumentCleanupJob({
        data: { storageObjectId: stalePending.id, objectKey: stalePending.objectKey },
      } as never);
      expect(staleCleanup.cleanedCount).toBe(1);
    });
  },
);
