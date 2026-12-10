import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import {
  AccountStatus,
  AgencyOperationalStatus,
  BookingStatus,
  JourneyStatus,
  PaymentStatus,
  PlatformRole,
  type RefundStatus,
  SecurityAlertSeverity,
  SettlementStatus,
  SosIncidentStatus,
  SupportTicketStatus,
  WorkflowVerificationStatus,
} from '../../generated/prisma/enums.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAdminAction } from '../../shared/utils/audit-log.js';
import type { AssignPlatformRoleBody } from './admin.schema.js';

export interface AdminActor {
  userId: string;
  actorRole: string;
  requestId?: string;
  ipAddress?: string;
}

export class AdminService {
  async getPlatformOverview() {
    const [
      totalUsers,
      activePassengers,
      activeDrivers,
      registeredAgencies,
      pendingDriverVerifications,
      activeJourneys,
      completedJourneys,
      cancelledJourneys,
      activeBookings,
      capturedPaymentsAgg,
      commissionAgg,
      pendingSettlementsAgg,
      openSosIncidents,
      openSupportTickets,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { globalRole: 'PASSENGER', isActive: true } }),
      prisma.driverProfile.count({ where: { isPlatformApproved: true, user: { isActive: true } } }),
      prisma.agency.count(),
      prisma.verificationCase.count({
        where: {
          ownerType: 'DRIVER',
          status: {
            in: [
              WorkflowVerificationStatus.PENDING_REVIEW,
              WorkflowVerificationStatus.UNDER_REVIEW,
            ],
          },
        },
      }),
      prisma.journeyOffer.count({
        where: {
          status: { in: [JourneyStatus.PUBLISHED, JourneyStatus.FULL, JourneyStatus.IN_PROGRESS] },
        },
      }),
      prisma.journeyOffer.count({ where: { status: JourneyStatus.COMPLETED } }),
      prisma.journeyOffer.count({ where: { status: JourneyStatus.CANCELLED } }),
      prisma.booking.count({
        where: {
          status: { in: [BookingStatus.PENDING, BookingStatus.ACCEPTED, BookingStatus.CONFIRMED] },
        },
      }),
      prisma.paymentTransaction.aggregate({
        where: {
          status: {
            in: [PaymentStatus.CAPTURED, PaymentStatus.PARTIALLY_REFUNDED, PaymentStatus.REFUNDED],
          },
        },
        _sum: { amountMinorUnits: true },
        _count: { id: true },
      }),
      prisma.booking.aggregate({
        where: {
          status: { in: [BookingStatus.CONFIRMED, BookingStatus.COMPLETED] },
        },
        _sum: { platformFeeMinor: true },
      }),
      prisma.settlementRecord.aggregate({
        where: { status: { in: [SettlementStatus.PENDING, SettlementStatus.PROCESSING] } },
        _sum: { netPayoutMinor: true },
        _count: { id: true },
      }),
      prisma.sosIncident.count({
        where: {
          status: {
            in: [
              SosIncidentStatus.OPEN,
              SosIncidentStatus.ACKNOWLEDGED,
              SosIncidentStatus.ESCALATED,
            ],
          },
        },
      }),
      prisma.supportTicket.count({
        where: {
          status: {
            in: [
              SupportTicketStatus.OPEN,
              SupportTicketStatus.IN_PROGRESS,
              SupportTicketStatus.WAITING_FOR_USER,
            ],
          },
        },
      }),
    ]);

    return {
      totalUsers,
      activePassengers,
      activeDrivers,
      registeredAgencies,
      pendingDriverVerifications,
      activeJourneys,
      completedJourneys,
      cancelledJourneys,
      activeBookings,
      capturedPaymentCount: capturedPaymentsAgg._count.id,
      paymentVolumeMinor: capturedPaymentsAgg._sum.amountMinorUnits ?? 0,
      platformCommissionMinor: commissionAgg._sum.platformFeeMinor ?? 0,
      pendingSettlementsCount: pendingSettlementsAgg._count.id,
      pendingSettlementsMinor: (pendingSettlementsAgg._sum.netPayoutMinor ?? 0n).toString(),
      openSosIncidents,
      openSupportTickets,
    };
  }

  async listUsers(params: {
    page: number;
    limit: number;
    search?: string;
    status?: AccountStatus;
  }) {
    const where = {
      ...(params.status ? { accountStatus: params.status } : {}),
      ...(params.search
        ? {
            OR: [
              { name: { contains: params.search, mode: 'insensitive' as const } },
              { email: { contains: params.search, mode: 'insensitive' as const } },
              { phoneNumber: { contains: params.search } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
        select: {
          id: true,
          name: true,
          email: true,
          phoneNumber: true,
          globalRole: true,
          accountStatus: true,
          isActive: true,
          isPlatformReviewer: true,
          emailVerified: true,
          phoneNumberVerified: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.user.count({ where }),
    ]);
    return { items, total };
  }

  async listDrivers(params: {
    page: number;
    limit: number;
    workflowStatus?: WorkflowVerificationStatus;
  }) {
    const where = {
      ...(params.workflowStatus ? { workflowStatus: params.workflowStatus } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.driverProfile.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
        select: {
          id: true,
          userId: true,
          driverCategory: true,
          verificationStatus: true,
          workflowStatus: true,
          onboardingStatus: true,
          isPlatformApproved: true,
          isAvailable: true,
          approvedAt: true,
          createdAt: true,
          user: { select: { name: true, email: true, accountStatus: true, isActive: true } },
        },
      }),
      prisma.driverProfile.count({ where }),
    ]);
    return { items, total };
  }

  async listAgencies(params: {
    page: number;
    limit: number;
    operationalStatus?: AgencyOperationalStatus;
    workflowStatus?: WorkflowVerificationStatus;
    search?: string;
  }) {
    const where = {
      ...(params.operationalStatus ? { operationalStatus: params.operationalStatus } : {}),
      ...(params.workflowStatus ? { workflowStatus: params.workflowStatus } : {}),
      ...(params.search
        ? {
            OR: [
              { name: { contains: params.search, mode: 'insensitive' as const } },
              { slug: { contains: params.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      prisma.agency.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
        select: {
          id: true,
          name: true,
          displayName: true,
          slug: true,
          ownerId: true,
          verificationStatus: true,
          workflowStatus: true,
          operationalStatus: true,
          isActive: true,
          createdAt: true,
        },
      }),
      prisma.agency.count({ where }),
    ]);
    return { items, total };
  }

  async listVehicles(params: {
    page: number;
    limit: number;
    verificationStatus?: WorkflowVerificationStatus;
  }) {
    const where = {
      ...(params.verificationStatus ? { verificationStatus: params.verificationStatus } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.vehicle.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
        select: {
          id: true,
          agencyId: true,
          ownerDriverProfileId: true,
          registrationNumber: true,
          category: true,
          manufacturer: true,
          model: true,
          seatingCapacity: true,
          verificationStatus: true,
          operationalStatus: true,
          isActive: true,
          createdAt: true,
        },
      }),
      prisma.vehicle.count({ where }),
    ]);
    return { items, total };
  }

  async listJourneys(params: { page: number; limit: number; status?: JourneyStatus }) {
    const where = { ...(params.status ? { status: params.status } : {}) };
    const [items, total] = await Promise.all([
      prisma.journeyOffer.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
        select: {
          id: true,
          driverProfileId: true,
          agencyId: true,
          providerType: true,
          originLabel: true,
          destinationLabel: true,
          departureTime: true,
          publishedSeats: true,
          reservedSeats: true,
          availableSeats: true,
          farePerSeatMinor: true,
          currency: true,
          status: true,
          createdAt: true,
        },
      }),
      prisma.journeyOffer.count({ where }),
    ]);
    return { items, total };
  }

  async listBookings(params: { page: number; limit: number; status?: BookingStatus }) {
    const where = { ...(params.status ? { status: params.status } : {}) };
    const [items, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
        select: {
          id: true,
          journeyId: true,
          passengerUserId: true,
          agencyId: true,
          seatsRequested: true,
          subtotalMinor: true,
          platformFeeMinor: true,
          totalAmountMinor: true,
          currency: true,
          status: true,
          createdAt: true,
        },
      }),
      prisma.booking.count({ where }),
    ]);
    return { items, total };
  }

  async listPayments(params: { page: number; limit: number; status?: PaymentStatus }) {
    const where = { ...(params.status ? { status: params.status } : {}) };
    const [items, total] = await Promise.all([
      prisma.paymentTransaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
        select: {
          id: true,
          bookingId: true,
          passengerUserId: true,
          providerName: true,
          providerOrderId: true,
          providerPaymentId: true,
          amountMinorUnits: true,
          currency: true,
          status: true,
          isMock: true,
          capturedAt: true,
          failedAt: true,
          failureReason: true,
          createdAt: true,
        },
      }),
      prisma.paymentTransaction.count({ where }),
    ]);
    return { items, total };
  }

  async listRefunds(params: { page: number; limit: number; status?: RefundStatus }) {
    const where = { ...(params.status ? { status: params.status } : {}) };
    const [items, total] = await Promise.all([
      prisma.refundTransaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      prisma.refundTransaction.count({ where }),
    ]);
    return { items, total };
  }

  async listSettlements(params: { page: number; limit: number; status?: SettlementStatus }) {
    const where = { ...(params.status ? { status: params.status } : {}) };
    const [rows, total] = await Promise.all([
      prisma.settlementRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      prisma.settlementRecord.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        grossAmountMinor: row.grossAmountMinor.toString(),
        commissionAmountMinor: row.commissionAmountMinor.toString(),
        netPayoutMinor: row.netPayoutMinor.toString(),
      })),
      total,
    };
  }

  async listSosIncidents(params: { page: number; limit: number; status?: SosIncidentStatus }) {
    const where = { ...(params.status ? { status: params.status } : {}) };
    const [items, total] = await Promise.all([
      prisma.sosIncident.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      prisma.sosIncident.count({ where }),
    ]);
    return { items, total };
  }

  async listSupportTickets(params: { page: number; limit: number; status?: SupportTicketStatus }) {
    const where = { ...(params.status ? { status: params.status } : {}) };
    const [items, total] = await Promise.all([
      prisma.supportTicket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
        select: {
          id: true,
          createdByUserId: true,
          agencyId: true,
          assignedToUserId: true,
          category: true,
          priority: true,
          status: true,
          subject: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.supportTicket.count({ where }),
    ]);
    return { items, total };
  }

  async suspendUser(actor: AdminActor, userId: string, reason: string) {
    if (actor.userId === userId) {
      throw new ConflictError(
        'Administrators cannot suspend their own account',
        'SELF_SUSPEND_DENIED',
      );
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundError('User not found', 'USER_NOT_FOUND');
    }
    if (user.accountStatus === AccountStatus.DELETED) {
      throw new ConflictError('Deleted account cannot be suspended', 'INVALID_ACCOUNT_STATE');
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: { accountStatus: AccountStatus.SUSPENDED, isActive: false },
        select: { id: true, accountStatus: true, isActive: true, updatedAt: true },
      });

      await tx.session.deleteMany({ where: { userId } });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'admin.user.suspended',
          targetType: 'User',
          targetId: userId,
          reason,
          beforeState: { accountStatus: user.accountStatus, isActive: user.isActive },
          afterState: { accountStatus: updated.accountStatus, isActive: updated.isActive },
          ipAddress: actor.ipAddress ?? null,
          requestId: actor.requestId ?? null,
        },
        tx,
      );

      return updated;
    });
  }

  async reactivateUser(actor: AdminActor, userId: string, reason: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundError('User not found', 'USER_NOT_FOUND');
    }
    if (user.accountStatus === AccountStatus.DELETED) {
      throw new ConflictError('Deleted account cannot be reactivated', 'INVALID_ACCOUNT_STATE');
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: { accountStatus: AccountStatus.ACTIVE, isActive: true, deactivatedAt: null },
        select: { id: true, accountStatus: true, isActive: true, updatedAt: true },
      });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'admin.user.reactivated',
          targetType: 'User',
          targetId: userId,
          reason,
          beforeState: { accountStatus: user.accountStatus, isActive: user.isActive },
          afterState: { accountStatus: updated.accountStatus, isActive: updated.isActive },
          ipAddress: actor.ipAddress ?? null,
          requestId: actor.requestId ?? null,
        },
        tx,
      );

      return updated;
    });
  }

  async suspendAgency(actor: AdminActor, agencyId: string, reason: string) {
    const agency = await prisma.agency.findUnique({ where: { id: agencyId } });
    if (!agency) {
      throw new NotFoundError('Agency not found', 'AGENCY_NOT_FOUND');
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.agency.update({
        where: { id: agencyId },
        data: { operationalStatus: AgencyOperationalStatus.SUSPENDED, isActive: false },
        select: { id: true, operationalStatus: true, isActive: true, updatedAt: true },
      });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'admin.agency.suspended',
          targetType: 'Agency',
          targetId: agencyId,
          reason,
          beforeState: {
            operationalStatus: agency.operationalStatus,
            isActive: agency.isActive,
          },
          afterState: {
            operationalStatus: updated.operationalStatus,
            isActive: updated.isActive,
          },
          ipAddress: actor.ipAddress ?? null,
          requestId: actor.requestId ?? null,
        },
        tx,
      );

      return updated;
    });
  }

  async reactivateAgency(actor: AdminActor, agencyId: string, reason: string) {
    const agency = await prisma.agency.findUnique({ where: { id: agencyId } });
    if (!agency) {
      throw new NotFoundError('Agency not found', 'AGENCY_NOT_FOUND');
    }

    const nextOperationalStatus =
      agency.workflowStatus === WorkflowVerificationStatus.APPROVED
        ? AgencyOperationalStatus.ACTIVE
        : AgencyOperationalStatus.INACTIVE;

    return prisma.$transaction(async (tx) => {
      const updated = await tx.agency.update({
        where: { id: agencyId },
        data: { operationalStatus: nextOperationalStatus, isActive: true },
        select: { id: true, operationalStatus: true, isActive: true, updatedAt: true },
      });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'admin.agency.reactivated',
          targetType: 'Agency',
          targetId: agencyId,
          reason,
          beforeState: {
            operationalStatus: agency.operationalStatus,
            isActive: agency.isActive,
          },
          afterState: {
            operationalStatus: updated.operationalStatus,
            isActive: updated.isActive,
          },
          ipAddress: actor.ipAddress ?? null,
          requestId: actor.requestId ?? null,
        },
        tx,
      );

      return updated;
    });
  }

  async reviewSuspiciousBooking(
    actor: AdminActor,
    bookingId: string,
    input: { flagSuspicious: boolean; notes: string },
  ) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        status: true,
        passengerUserId: true,
        agencyId: true,
        totalAmountMinor: true,
      },
    });
    if (!booking) {
      throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
    }

    return prisma.$transaction(async (tx) => {
      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: input.flagSuspicious
            ? 'admin.booking.flagged_suspicious'
            : 'admin.booking.reviewed',
          targetType: 'Booking',
          targetId: booking.id,
          reason: input.notes,
          afterState: { flagSuspicious: input.flagSuspicious, status: booking.status },
          ipAddress: actor.ipAddress ?? null,
          requestId: actor.requestId ?? null,
        },
        tx,
      );

      let createdAlertId: string | null = null;
      if (input.flagSuspicious) {
        const expiresAt = new Date(
          Date.now() + env.SECURITY_ALERT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
        );
        const alert = await tx.securityAlert.create({
          data: {
            alertType: 'SUSPICIOUS_BOOKING_REVIEWED',
            severity: SecurityAlertSeverity.HIGH,
            userId: booking.passengerUserId,
            agencyId: booking.agencyId,
            summary: `Booking ${booking.id} flagged suspicious during admin review`,
            details: { bookingId: booking.id, notes: input.notes },
            expiresAt,
          },
        });
        createdAlertId = alert.id;
      }

      return {
        bookingId: booking.id,
        flaggedSuspicious: input.flagSuspicious,
        alertId: createdAlertId,
      };
    });
  }

  async listRoleAssignments(params: { page: number; limit: number }) {
    const [items, total] = await Promise.all([
      prisma.adminRoleAssignment.findMany({
        orderBy: { createdAt: 'desc' },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
      }),
      prisma.adminRoleAssignment.count(),
    ]);
    return { items, total };
  }

  async assignPlatformRole(actor: AdminActor, input: AssignPlatformRoleBody) {
    const targetUser = await prisma.user.findUnique({ where: { id: input.userId } });
    if (!targetUser) {
      throw new NotFoundError('Target user not found', 'USER_NOT_FOUND');
    }

    return prisma.$transaction(async (tx) => {
      const assignment = await tx.adminRoleAssignment.upsert({
        where: { userId_role: { userId: input.userId, role: input.role } },
        create: {
          userId: input.userId,
          role: input.role,
          permissions: input.permissions,
          isActive: true,
          grantedByUserId: actor.userId,
          reason: input.reason,
          ...(input.expiresAt ? { expiresAt: new Date(input.expiresAt) } : {}),
        },
        update: {
          permissions: input.permissions,
          isActive: true,
          revokedAt: null,
          grantedByUserId: actor.userId,
          reason: input.reason,
          ...(input.expiresAt ? { expiresAt: new Date(input.expiresAt) } : { expiresAt: null }),
        },
      });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'admin.role.assigned',
          targetType: 'AdminRoleAssignment',
          targetId: assignment.id,
          reason: input.reason,
          afterState: {
            targetUserId: input.userId,
            role: input.role,
            permissions: input.permissions,
          },
          ipAddress: actor.ipAddress ?? null,
          requestId: actor.requestId ?? null,
        },
        tx,
      );

      return assignment;
    });
  }

  async revokePlatformRole(actor: AdminActor, assignmentId: string, reason: string) {
    const existing = await prisma.adminRoleAssignment.findUnique({
      where: { id: assignmentId },
    });
    if (!existing) {
      throw new NotFoundError('Role assignment not found', 'ROLE_ASSIGNMENT_NOT_FOUND');
    }
    if (existing.userId === actor.userId && existing.role === PlatformRole.PLATFORM_ADMIN) {
      throw new ForbiddenError(
        'Cannot revoke your own active PLATFORM_ADMIN role',
        'SELF_ROLE_REVOKE_DENIED',
      );
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.adminRoleAssignment.update({
        where: { id: assignmentId },
        data: { isActive: false, revokedAt: new Date() },
      });

      await recordAdminAction(
        {
          actorUserId: actor.userId,
          actorRole: actor.actorRole,
          action: 'admin.role.revoked',
          targetType: 'AdminRoleAssignment',
          targetId: assignmentId,
          reason,
          beforeState: { isActive: existing.isActive, role: existing.role },
          afterState: { isActive: updated.isActive, role: updated.role },
          ipAddress: actor.ipAddress ?? null,
          requestId: actor.requestId ?? null,
        },
        tx,
      );

      return updated;
    });
  }
}

export const adminService = new AdminService();
