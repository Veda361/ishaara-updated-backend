import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../../config/database.js';
import {
  AgencyOperationalStatus,
  AgencyRole,
  DriverCategory,
  GlobalRole,
  MembershipStatus,
  VerificationStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { DriverInvitationsService } from '../../modules/driver-invitations/driver-invitations.service.js';
import { DriversService } from '../../modules/drivers/drivers.service.js';
import { PassengersService } from '../../modules/passengers/passengers.service.js';
import { UsersService } from '../../modules/users/users.service.js';
import { ACCOUNT_STATUSES, GLOBAL_ROLES } from '../../shared/constants/roles.js';

const runPostgis = process.env['RUN_POSTGIS_TESTS'] === 'true';

describe.skipIf(!runPostgis)(
  'Phase 7C Real PostgreSQL Identity, Onboarding & Transactional Invitation Tests',
  () => {
    const suffix = Date.now();
    const createdUserIds: string[] = [];
    const createdAgencyIds: string[] = [];

    const usersService = new UsersService();
    const passengersService = new PassengersService();
    const driversService = new DriversService();
    const invitationsService = new DriverInvitationsService();

    afterAll(async () => {
      try {
        if (createdAgencyIds.length > 0) {
          await prisma.agencyDriver.deleteMany({
            where: { agencyId: { in: createdAgencyIds } },
          });
          await prisma.agencyMembership.deleteMany({
            where: { agencyId: { in: createdAgencyIds } },
          });
          await prisma.agencyInvitation.deleteMany({
            where: { agencyId: { in: createdAgencyIds } },
          });
          await prisma.agency.deleteMany({
            where: { id: { in: createdAgencyIds } },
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

    it('persists passenger profile completion, driver onboarding restoration, and transactional single-use agency invitations on real PostgreSQL', async () => {
      const passengerUser = await prisma.user.create({
        data: {
          name: 'Phase7C Passenger',
          email: `p7c-passenger-${suffix}@ishaara.test`,
          emailVerified: true,
          phoneNumber: `+9191${String(suffix).slice(-8)}`,
          phoneNumberVerified: true,
          globalRole: GlobalRole.PASSENGER,
        },
      });
      createdUserIds.push(passengerUser.id);

      const ownerUser = await prisma.user.create({
        data: {
          name: 'Phase7C Agency Owner',
          email: `p7c-owner-${suffix}@ishaara.test`,
          emailVerified: true,
          phoneNumber: `+9192${String(suffix).slice(-8)}`,
          phoneNumberVerified: true,
          globalRole: GlobalRole.PASSENGER,
        },
      });
      createdUserIds.push(ownerUser.id);

      const driverPhone = `+9193${String(suffix).slice(-8)}`;
      const driverUser = await prisma.user.create({
        data: {
          name: 'Phase7C Driver',
          email: `p7c-driver-${suffix}@ishaara.test`,
          emailVerified: true,
          phoneNumber: driverPhone,
          phoneNumberVerified: true,
          globalRole: GlobalRole.INDIVIDUAL_DRIVER,
        },
      });
      createdUserIds.push(driverUser.id);

      const otherUser = await prisma.user.create({
        data: {
          name: 'Phase7C SamePhone User',
          email: `p7c-other-${suffix}@ishaara.test`,
          emailVerified: true,
          phoneNumber: `+9194${String(suffix).slice(-8)}`,
          phoneNumberVerified: true,
          globalRole: GlobalRole.PASSENGER,
        },
      });
      createdUserIds.push(otherUser.id);

      // 1. Passenger profile completion & restoration
      const initialPassenger = await passengersService.getOrInitializeProfile(passengerUser.id);
      expect(initialPassenger.isProfileCompleted).toBe(false);

      const updatedPassenger = await passengersService.updateMyProfile({
        userId: passengerUser.id,
        input: {
          emergencyContactName: 'Anil Kumar',
          emergencyContactPhone: '+919811122233',
          preferences: {
            campus: 'SRGI Jhansi Main Campus',
            studentId: `STU${String(suffix).slice(-5)}`,
            seatPreference: 'WINDOW',
          },
        },
      });
      expect(updatedPassenger.isProfileCompleted).toBe(true);
      expect(updatedPassenger.preferences?.campus).toBe('SRGI Jhansi Main Campus');

      const restoredPassenger = await passengersService.getOrInitializeProfile(passengerUser.id);
      expect(restoredPassenger.isProfileCompleted).toBe(true);
      expect(restoredPassenger.emergencyContactName).toBe('Anil Kumar');

      // 2. Driver onboarding & availability restriction
      await expect(driversService.getMyDriverProfile(driverUser.id)).rejects.toMatchObject({
        code: 'DRIVER_NOT_FOUND',
      });

      const onboarded = await driversService.onboardDriver({
        userId: driverUser.id,
        input: {
          driverCategory: DriverCategory.INDIVIDUAL,
          licenceReference: `UP93-${String(suffix).slice(-6)}`,
        },
      });
      expect(onboarded.onboardingStatus).toBe('PROFILE_COMPLETED');
      expect(onboarded.isPlatformApproved).toBe(false);

      await expect(
        driversService.updateMyDriverProfile({
          userId: driverUser.id,
          input: { isAvailable: true },
        }),
      ).rejects.toMatchObject({ code: 'DRIVER_NOT_APPROVED' });

      // 3. Transactional agency invitation creation, validation, acceptance & replay rejection
      const agency = await prisma.agency.create({
        data: {
          name: `Phase7C Shuttle ${suffix}`,
          slug: `p7c-shuttle-${suffix}`,
          ownerId: ownerUser.id,
          verificationStatus: VerificationStatus.VERIFIED,
          workflowStatus: WorkflowVerificationStatus.APPROVED,
          operationalStatus: AgencyOperationalStatus.ACTIVE,
        },
      });
      createdAgencyIds.push(agency.id);

      const createdInvite = await invitationsService.createInvitation({
        agencyId: agency.id,
        invitedByUserId: ownerUser.id,
        input: {
          phoneNumber: driverPhone,
          email: driverUser.email,
          targetRole: AgencyRole.AGENCY_DRIVER,
        },
      });

      const validated = await invitationsService.validateInvitationToken(createdInvite.inviteToken);
      expect(validated.valid).toBe(true);
      expect(validated.agencyId).toBe(agency.id);

      const otherAuthUser = {
        id: otherUser.id,
        name: otherUser.name,
        email: otherUser.email,
        emailVerified: true,
        phoneNumber: otherUser.phoneNumber,
        phoneNumberVerified: true,
        globalRole: GLOBAL_ROLES.PASSENGER,
        accountStatus: ACCOUNT_STATUSES.ACTIVE,
        isActive: true,
        isPlatformReviewer: false,
      };

      const driverAuthUser = {
        id: driverUser.id,
        name: driverUser.name,
        email: driverUser.email,
        emailVerified: true,
        phoneNumber: driverPhone,
        phoneNumberVerified: true,
        globalRole: GLOBAL_ROLES.INDIVIDUAL_DRIVER,
        accountStatus: ACCOUNT_STATUSES.ACTIVE,
        isActive: true,
        isPlatformReviewer: false,
      };

      // Mismatched user cannot accept
      await expect(
        invitationsService.acceptInvitationByToken({
          rawToken: createdInvite.inviteToken,
          user: otherAuthUser,
        }),
      ).rejects.toMatchObject({ code: 'INVITATION_IDENTITY_MISMATCH' });

      // Matching user accepts once transactionally
      const accepted = await invitationsService.acceptInvitationByToken({
        rawToken: createdInvite.inviteToken,
        user: driverAuthUser,
      });
      expect(accepted.alreadyAccepted).toBe(false);
      expect(accepted.agencyId).toBe(agency.id);

      // Same user re-accepting is idempotent (`alreadyAccepted: true`)
      const reAccepted = await invitationsService.acceptInvitationByToken({
        rawToken: createdInvite.inviteToken,
        user: driverAuthUser,
      });
      expect(reAccepted.alreadyAccepted).toBe(true);

      // Verify UsersService returns suspended memberships safely when revoked/suspended
      await prisma.agencyMembership.update({
        where: { id: accepted.membershipId },
        data: { status: MembershipStatus.SUSPENDED, isActive: false },
      });
      const userView = await usersService.getMyProfile(driverUser.id);
      const suspendedMembership = userView.agencyMemberships.find((m) => m.agencyId === agency.id);
      expect(suspendedMembership?.status).toBe(MembershipStatus.SUSPENDED);
      expect(suspendedMembership?.isActive).toBe(false);
    });
  },
);
