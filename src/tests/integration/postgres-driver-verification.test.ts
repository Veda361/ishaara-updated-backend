import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/database.js';
import {
  AccountStatus,
  AgencyOperationalStatus,
  AgencyRole,
  DocumentType,
  DriverCategory,
  DriverOnboardingStatus,
  GlobalRole,
  MembershipStatus,
  NotificationChannel,
  PlatformRole,
  StorageUploadStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { adminDriverVerificationService } from '../../modules/admin/admin-driver-verification.service.js';
import { prismaDriversRepository } from '../../modules/drivers/drivers.repository.js';
import { documentsService } from '../../modules/verification/verification.service.js';

const runPostgres = process.env['RUN_POSTGIS_TESTS'] === 'true';

describe.skipIf(!runPostgres)(
  'Real PostgreSQL Driver Verification Management Integration Tests',
  () => {
    const suffix = Date.now();
    const createdUserIds: string[] = [];
    const createdAgencyIds: string[] = [];
    const createdStorageObjectIds: string[] = [];

    let adminUserId = '';
    let individualDriverUserId = '';
    let agencyDriverUserId = '';
    let unsubmittedDriverUserId = '';
    let agencyAOwnerId = '';
    let agencyBOwnerId = '';

    let agencyAId = '';
    let agencyBId = '';
    let individualDriverProfileId = '';
    let agencyDriverProfileId = '';
    let unsubmittedDriverProfileId = '';

    let individualDlStorageId = '';
    let individualIdStorageId = '';
    let agencyDlStorageId = '';
    let agencyIdStorageId = '';

    beforeAll(async () => {
      const adminUser = await prisma.user.create({
        data: {
          email: `test-verif-admin-${suffix}@ishaara.local`,
          name: `Test Verif Admin ${suffix}`,
          globalRole: GlobalRole.PASSENGER,
          accountStatus: AccountStatus.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          adminRoleAssignments: {
            create: {
              role: PlatformRole.PLATFORM_ADMIN,
              isActive: true,
            },
          },
        },
      });
      adminUserId = adminUser.id;
      createdUserIds.push(adminUserId);

      // Unsubmitted driver (should NOT appear in verification queue)
      const unsubUser = await prisma.user.create({
        data: {
          email: `test-unsub-${suffix}@ishaara.local`,
          name: `Unsubmitted Draft ${suffix}`,
          globalRole: GlobalRole.PASSENGER,
          accountStatus: AccountStatus.ACTIVE,
          isActive: true,
        },
      });
      unsubmittedDriverUserId = unsubUser.id;
      createdUserIds.push(unsubmittedDriverUserId);

      const unsubProfile = await prismaDriversRepository.upsertOnboarding({
        userId: unsubmittedDriverUserId,
        input: {
          driverCategory: 'INDIVIDUAL',
          licenceReference: `UNSUB-${suffix}`,
        },
      });
      unsubmittedDriverProfileId = unsubProfile.id;

      // Submitted Individual driver
      const indUser = await prisma.user.create({
        data: {
          email: `test-ind-driver-${suffix}@ishaara.local`,
          name: `Aarav Individual ${suffix}`,
          phoneNumber: '+919876500111',
          globalRole: GlobalRole.PASSENGER,
          accountStatus: AccountStatus.ACTIVE,
          isActive: true,
        },
      });
      individualDriverUserId = indUser.id;
      createdUserIds.push(individualDriverUserId);

      const indProfile = await prismaDriversRepository.upsertOnboarding({
        userId: individualDriverUserId,
        input: {
          driverCategory: 'INDIVIDUAL',
          licenceReference: `DL-IND-${suffix}`,
        },
      });
      individualDriverProfileId = indProfile.id;

      const indDlStorage = await prisma.storageObject.create({
        data: {
          ownerUserId: individualDriverUserId,
          objectKey: `private/drivers/${individualDriverUserId}/driving_licence/${randomUUID()}.pdf`,
          bucket: 'ishaara-private',
          mimeType: 'application/pdf',
          fileExtension: '.pdf',
          sizeBytes: 24576,
          uploadStatus: StorageUploadStatus.UPLOADED,
          uploadedAt: new Date(),
        },
      });
      individualDlStorageId = indDlStorage.id;
      createdStorageObjectIds.push(individualDlStorageId);

      // First submit ONLY driving licence so we can also verify missing-docs guard
      await prismaDriversRepository.submitDocument({
        userId: individualDriverUserId,
        driverProfileId: individualDriverProfileId,
        input: {
          storageObjectId: individualDlStorageId,
          documentType: DocumentType.DRIVING_LICENCE,
          documentNumber: `DL-IND-${suffix}`,
        },
      });

      // Agency A + Owner + Agency Driver
      const ownerA = await prisma.user.create({
        data: {
          email: `test-owner-a-${suffix}@ishaara.local`,
          name: `Agency A Owner ${suffix}`,
          globalRole: GlobalRole.PASSENGER,
          accountStatus: AccountStatus.ACTIVE,
          isActive: true,
        },
      });
      agencyAOwnerId = ownerA.id;
      createdUserIds.push(agencyAOwnerId);

      const agencyA = await prisma.agency.create({
        data: {
          name: `Bundelkhand Fleet ${suffix}`,
          slug: `bundelkhand-fleet-${suffix}`,
          ownerId: agencyAOwnerId,
          verificationStatus: VerificationStatus.VERIFIED,
          workflowStatus: WorkflowVerificationStatus.APPROVED,
          operationalStatus: AgencyOperationalStatus.ACTIVE,
          memberships: {
            create: {
              userId: agencyAOwnerId,
              role: AgencyRole.AGENCY_OWNER,
              status: MembershipStatus.ACTIVE,
              isActive: true,
            },
          },
        },
      });
      agencyAId = agencyA.id;
      createdAgencyIds.push(agencyAId);

      // Agency B owner for tenant isolation check
      const ownerB = await prisma.user.create({
        data: {
          email: `test-owner-b-${suffix}@ishaara.local`,
          name: `Agency B Owner ${suffix}`,
          globalRole: GlobalRole.PASSENGER,
          accountStatus: AccountStatus.ACTIVE,
          isActive: true,
        },
      });
      agencyBOwnerId = ownerB.id;
      createdUserIds.push(agencyBOwnerId);

      const agencyB = await prisma.agency.create({
        data: {
          name: `Other Fleet ${suffix}`,
          slug: `other-fleet-${suffix}`,
          ownerId: agencyBOwnerId,
          verificationStatus: VerificationStatus.VERIFIED,
          workflowStatus: WorkflowVerificationStatus.APPROVED,
          operationalStatus: AgencyOperationalStatus.ACTIVE,
          memberships: {
            create: {
              userId: agencyBOwnerId,
              role: AgencyRole.AGENCY_OWNER,
              status: MembershipStatus.ACTIVE,
              isActive: true,
            },
          },
        },
      });
      agencyBId = agencyB.id;
      createdAgencyIds.push(agencyBId);

      // Agency driver
      const agDriverUser = await prisma.user.create({
        data: {
          email: `test-ag-driver-${suffix}@ishaara.local`,
          name: `Vikram AgencyDriver ${suffix}`,
          phoneNumber: '+919876500222',
          globalRole: GlobalRole.PASSENGER,
          accountStatus: AccountStatus.ACTIVE,
          isActive: true,
        },
      });
      agencyDriverUserId = agDriverUser.id;
      createdUserIds.push(agencyDriverUserId);

      await prisma.agencyMembership.create({
        data: {
          agencyId: agencyAId,
          userId: agencyDriverUserId,
          role: AgencyRole.AGENCY_DRIVER,
          status: MembershipStatus.ACTIVE,
          isActive: true,
        },
      });

      const agProfile = await prismaDriversRepository.upsertOnboarding({
        userId: agencyDriverUserId,
        input: {
          driverCategory: 'AGENCY',
          licenceReference: `DL-AG-${suffix}`,
        },
      });
      agencyDriverProfileId = agProfile.id;

      await prisma.agencyDriver.create({
        data: {
          agencyId: agencyAId,
          driverProfileId: agencyDriverProfileId,
          approvalStatus: VerificationStatus.PENDING,
          onboardingStatus: DriverOnboardingStatus.DOCUMENTS_SUBMITTED,
          canPublishJourneys: false,
          isActive: true,
          joinedAt: new Date(),
        },
      });

      const agDlStorage = await prisma.storageObject.create({
        data: {
          ownerUserId: agencyDriverUserId,
          objectKey: `private/drivers/${agencyDriverUserId}/driving_licence/${randomUUID()}.pdf`,
          bucket: 'ishaara-private',
          mimeType: 'application/pdf',
          fileExtension: '.pdf',
          sizeBytes: 18432,
          uploadStatus: StorageUploadStatus.UPLOADED,
          uploadedAt: new Date(),
        },
      });
      agencyDlStorageId = agDlStorage.id;
      createdStorageObjectIds.push(agencyDlStorageId);

      const agIdStorage = await prisma.storageObject.create({
        data: {
          ownerUserId: agencyDriverUserId,
          objectKey: `private/drivers/${agencyDriverUserId}/identity_card/${randomUUID()}.png`,
          bucket: 'ishaara-private',
          mimeType: 'image/png',
          fileExtension: '.png',
          sizeBytes: 32768,
          uploadStatus: StorageUploadStatus.UPLOADED,
          uploadedAt: new Date(),
        },
      });
      agencyIdStorageId = agIdStorage.id;
      createdStorageObjectIds.push(agencyIdStorageId);

      await prismaDriversRepository.submitDocument({
        userId: agencyDriverUserId,
        driverProfileId: agencyDriverProfileId,
        input: { storageObjectId: agencyDlStorageId, documentType: DocumentType.DRIVING_LICENCE },
      });
      await prismaDriversRepository.submitDocument({
        userId: agencyDriverUserId,
        driverProfileId: agencyDriverProfileId,
        input: { storageObjectId: agencyIdStorageId, documentType: DocumentType.IDENTITY_CARD },
      });
    });

    afterAll(async () => {
      await prisma.notificationRecord.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.adminActionLog.deleteMany({
        where: { actorUserId: { in: createdUserIds } },
      });
      await prisma.auditLog.deleteMany({
        where: { actorId: { in: createdUserIds } },
      });
      await prisma.documentRecord.deleteMany({
        where: { ownerUserId: { in: createdUserIds } },
      });
      await prisma.storageObject.deleteMany({
        where: { id: { in: createdStorageObjectIds } },
      });
      await prisma.verificationCase.deleteMany({
        where: {
          driverProfileId: {
            in: [
              individualDriverProfileId,
              agencyDriverProfileId,
              unsubmittedDriverProfileId,
            ].filter(Boolean),
          },
        },
      });
      if (createdAgencyIds.length > 0) {
        await prisma.agency.deleteMany({ where: { id: { in: createdAgencyIds } } });
      }
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    });

    it('lists submitted individual and agency drivers, excludes unsubmitted drivers, and filters accurately', async () => {
      const searchBoth = await adminDriverVerificationService.listDriverVerifications({
        page: 1,
        limit: 20,
        search: String(suffix),
      });

      const returnedIds = searchBoth.items.map((item) => item.driverProfileId);
      expect(returnedIds).toContain(individualDriverProfileId);
      expect(returnedIds).toContain(agencyDriverProfileId);
      expect(returnedIds).not.toContain(unsubmittedDriverProfileId);

      const agencyOnly = await adminDriverVerificationService.listDriverVerifications({
        page: 1,
        limit: 20,
        search: String(suffix),
        driverType: DriverCategory.AGENCY,
      });
      expect(agencyOnly.items).toHaveLength(1);
      expect(agencyOnly.items[0]?.agencyId).toBe(agencyAId);
      expect(agencyOnly.items[0]?.agencyName).toContain('Bundelkhand Fleet');
      expect(agencyOnly.items[0]?.maskedPhoneNumber).toBe('+91******0222');
      expect(agencyOnly.items[0]?.documentSummary.submittedCount).toBe(2);
      expect(agencyOnly.items[0]?.documentSummary.missingCount).toBe(0);
    });

    it('enforces eligibility checks, targeted resubmission, immutable audit history, notifications, and agency tenant isolation', async () => {
      const actor = {
        userId: adminUserId,
        actorRole: 'PLATFORM_ADMIN',
      };

      // Approving individual driver without IDENTITY_CARD must fail
      await expect(
        adminDriverVerificationService.transitionByDriverProfile({
          actor,
          driverProfileId: individualDriverProfileId,
          targetStatus: WorkflowVerificationStatus.APPROVED,
        }),
      ).rejects.toMatchObject({
        code: 'MISSING_REQUIRED_DOCUMENTS',
      });

      // Add IDENTITY_CARD, then approve
      const indIdStorage = await prisma.storageObject.create({
        data: {
          ownerUserId: individualDriverUserId,
          objectKey: `private/drivers/${individualDriverUserId}/identity_card/${randomUUID()}.jpg`,
          bucket: 'ishaara-private',
          mimeType: 'image/jpeg',
          fileExtension: '.jpg',
          sizeBytes: 15000,
          uploadStatus: StorageUploadStatus.UPLOADED,
          uploadedAt: new Date(),
        },
      });
      createdStorageObjectIds.push(indIdStorage.id);

      await prismaDriversRepository.submitDocument({
        userId: individualDriverUserId,
        driverProfileId: individualDriverProfileId,
        input: { storageObjectId: indIdStorage.id, documentType: DocumentType.IDENTITY_CARD },
      });
      individualIdStorageId = indIdStorage.id;
      expect(individualIdStorageId).toBeTruthy();

      await adminDriverVerificationService.transitionByDriverProfile({
        actor,
        driverProfileId: individualDriverProfileId,
        targetStatus: WorkflowVerificationStatus.APPROVED,
        notes: 'All identity and licence docs verified',
      });

      const updatedInd = await prisma.driverProfile.findUniqueOrThrow({
        where: { id: individualDriverProfileId },
        include: { user: true },
      });
      expect(updatedInd.isPlatformApproved).toBe(true);
      expect(updatedInd.workflowStatus).toBe(WorkflowVerificationStatus.APPROVED);
      expect(updatedInd.user.globalRole).toBe(GlobalRole.INDIVIDUAL_DRIVER);

      // Duplicate approval fails safely
      await expect(
        adminDriverVerificationService.transitionByDriverProfile({
          actor,
          driverProfileId: individualDriverProfileId,
          targetStatus: WorkflowVerificationStatus.APPROVED,
        }),
      ).rejects.toMatchObject({
        code: 'INVALID_VERIFICATION_TRANSITION',
      });

      // Agency driver: start review, then targeted resubmission for DL only
      await adminDriverVerificationService.transitionByDriverProfile({
        actor,
        driverProfileId: agencyDriverProfileId,
        targetStatus: WorkflowVerificationStatus.UNDER_REVIEW,
      });

      const detailBeforeResub =
        await adminDriverVerificationService.getDriverVerificationDetail(agencyDriverProfileId);
      const dlDoc = detailBeforeResub.documents.find(
        (d) => d.documentType === DocumentType.DRIVING_LICENCE,
      );
      expect(dlDoc).toBeDefined();
      if (!dlDoc) {
        throw new Error('Expected DRIVING_LICENCE document to exist');
      }

      await adminDriverVerificationService.transitionByDriverProfile({
        actor,
        driverProfileId: agencyDriverProfileId,
        targetStatus: WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
        reason: 'Please upload a clearer photo of the driving licence',
        documentIds: [dlDoc.id],
      });

      const detailAfterResub =
        await adminDriverVerificationService.getDriverVerificationDetail(agencyDriverProfileId);
      expect(detailAfterResub.workflowStatus).toBe(
        WorkflowVerificationStatus.RESUBMISSION_REQUIRED,
      );
      const updatedDl = detailAfterResub.documents.find((d) => d.id === dlDoc.id);
      const updatedIdCard = detailAfterResub.documents.find(
        (d) => d.documentType === DocumentType.IDENTITY_CARD,
      );
      expect(updatedDl?.status).toBe(WorkflowVerificationStatus.RESUBMISSION_REQUIRED);
      expect(updatedIdCard?.status).not.toBe(WorkflowVerificationStatus.RESUBMISSION_REQUIRED);
      expect(detailAfterResub.reviewHistory.length).toBeGreaterThanOrEqual(2);

      // Check notification record created in DB
      const notifications = await prisma.notificationRecord.findMany({
        where: { userId: individualDriverUserId, channel: NotificationChannel.IN_APP },
      });
      expect(notifications.some((n) => n.eventType === 'VERIFICATION_APPROVED')).toBe(true);

      // Agency tenant isolation: Agency B owner CANNOT download Agency A driver's doc
      await expect(
        documentsService.createAuthorizedDownloadUrl({
          storageObjectId: agencyDlStorageId,
          actorUserId: agencyBOwnerId,
          isPlatformReviewer: false,
        }),
      ).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    });
  },
);
