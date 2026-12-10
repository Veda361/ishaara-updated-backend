import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import {
  AgencyRole,
  BookingStatus,
  JourneyStatus,
  SosIncidentStatus,
} from '../../generated/prisma/enums.js';
import {
  enqueueSosEscalationJob,
  enqueueUserNotificationDispatch,
} from '../../jobs/producers/phase5-jobs.js';
import { phase5RealtimePublisher } from '../../realtime/publishers/phase5-events.publisher.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAdminAction, recordAuditLog } from '../../shared/utils/audit-log.js';
import { assertValidSosTransition } from './sos-state-machine.js';
import type {
  AssignSosBody,
  CreateSosBody,
  ResolveSosBody,
  SosActionNotesBody,
} from './sos.schema.js';

const RECENT_FALLBACK_WINDOW_MS = 24 * 60 * 60 * 1000;

export class SosService {
  private async isAgencySafetyManager(userId: string, agencyId: string): Promise<boolean> {
    const membership = await prisma.agencyMembership.findFirst({
      where: {
        agencyId,
        userId,
        isActive: true,
        role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
        agency: { isActive: true },
      },
      select: { id: true },
    });
    return membership !== null;
  }

  private async resolveEmergencyTripContext(params: {
    actorUserId: string;
    bookingId?: string;
    journeyId?: string;
  }): Promise<{
    bookingId: string | null;
    journeyId: string;
    agencyId: string | null;
    peerUserId: string | null;
  }> {
    const cutoff = new Date(Date.now() - RECENT_FALLBACK_WINDOW_MS);

    if (params.bookingId) {
      const booking = await prisma.booking.findUnique({
        where: { id: params.bookingId },
        include: {
          journey: {
            select: {
              id: true,
              agencyId: true,
              driverProfile: { select: { userId: true } },
            },
          },
        },
      });

      if (!booking) {
        throw new NotFoundError('Booking not found for SOS context', 'BOOKING_NOT_FOUND');
      }

      const driverUserId = booking.journey.driverProfile.userId;
      if (booking.passengerUserId !== params.actorUserId && driverUserId !== params.actorUserId) {
        throw new ForbiddenError(
          'You are not authorized to trigger SOS for this booking',
          'SOS_CONTEXT_DENIED',
        );
      }

      const isEligibleStatus =
        booking.status === BookingStatus.ACCEPTED ||
        booking.status === BookingStatus.CONFIRMED ||
        (booking.status === BookingStatus.COMPLETED &&
          booking.completedAt !== null &&
          booking.completedAt >= cutoff);

      if (!isEligibleStatus) {
        throw new ConflictError(
          `Booking status ${booking.status} is not eligible for active SOS triggering`,
          'SOS_BOOKING_NOT_ELIGIBLE',
        );
      }

      if (params.journeyId && params.journeyId !== booking.journeyId) {
        throw new ConflictError(
          'bookingId does not belong to specified journeyId',
          'SOS_CONTEXT_MISMATCH',
        );
      }

      return {
        bookingId: booking.id,
        journeyId: booking.journeyId,
        agencyId: booking.agencyId,
        peerUserId:
          booking.passengerUserId === params.actorUserId ? driverUserId : booking.passengerUserId,
      };
    }

    if (params.journeyId) {
      const journey = await prisma.journeyOffer.findUnique({
        where: { id: params.journeyId },
        include: {
          driverProfile: { select: { userId: true } },
        },
      });

      if (!journey) {
        throw new NotFoundError('Journey not found for SOS context', 'JOURNEY_NOT_FOUND');
      }

      if (journey.driverProfile.userId === params.actorUserId) {
        const isEligibleJourney =
          journey.status === JourneyStatus.PUBLISHED ||
          journey.status === JourneyStatus.FULL ||
          journey.status === JourneyStatus.IN_PROGRESS ||
          (journey.status === JourneyStatus.COMPLETED && journey.updatedAt >= cutoff);

        if (!isEligibleJourney) {
          throw new ConflictError(
            `Journey status ${journey.status} is not eligible for SOS`,
            'SOS_JOURNEY_NOT_ELIGIBLE',
          );
        }

        return {
          bookingId: null,
          journeyId: journey.id,
          agencyId: journey.agencyId,
          peerUserId: null,
        };
      }

      const passengerBooking = await prisma.booking.findFirst({
        where: {
          journeyId: journey.id,
          passengerUserId: params.actorUserId,
          OR: [
            { status: { in: [BookingStatus.ACCEPTED, BookingStatus.CONFIRMED] } },
            { status: BookingStatus.COMPLETED, completedAt: { gte: cutoff } },
          ],
        },
        select: { id: true },
      });

      if (!passengerBooking) {
        throw new ForbiddenError(
          'You are not an eligible participant on this journey',
          'SOS_CONTEXT_DENIED',
        );
      }

      return {
        bookingId: passengerBooking.id,
        journeyId: journey.id,
        agencyId: journey.agencyId,
        peerUserId: journey.driverProfile.userId,
      };
    }

    // Emergency fallback policy: match the most recent active/confirmed/in-progress booking or journey.
    const activeBooking = await prisma.booking.findFirst({
      where: {
        passengerUserId: params.actorUserId,
        OR: [
          { status: { in: [BookingStatus.CONFIRMED, BookingStatus.ACCEPTED] } },
          { status: BookingStatus.COMPLETED, completedAt: { gte: cutoff } },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      include: {
        journey: {
          select: {
            id: true,
            agencyId: true,
            driverProfile: { select: { userId: true } },
          },
        },
      },
    });

    if (activeBooking) {
      return {
        bookingId: activeBooking.id,
        journeyId: activeBooking.journey.id,
        agencyId: activeBooking.agencyId,
        peerUserId: activeBooking.journey.driverProfile.userId,
      };
    }

    const activeDriverJourney = await prisma.journeyOffer.findFirst({
      where: {
        driverProfile: { userId: params.actorUserId },
        status: { in: [JourneyStatus.IN_PROGRESS, JourneyStatus.PUBLISHED, JourneyStatus.FULL] },
      },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, agencyId: true },
    });

    if (activeDriverJourney) {
      return {
        bookingId: null,
        journeyId: activeDriverJourney.id,
        agencyId: activeDriverJourney.agencyId,
        peerUserId: null,
      };
    }

    throw new ConflictError(
      'No active or recent booking or journey found to associate with this SOS alert',
      'NO_ACTIVE_TRIP_FOR_SOS',
    );
  }

  async triggerSos(params: {
    actorUserId: string;
    input: CreateSosBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const existing = await prisma.sosIncident.findUnique({
      where: { idempotencyKey: params.input.idempotencyKey },
      include: { history: { orderBy: { createdAt: 'asc' } } },
    });

    if (existing) {
      if (existing.triggeredByUserId !== params.actorUserId) {
        throw new ConflictError(
          'Idempotency key belongs to another user',
          'IDEMPOTENCY_KEY_CONFLICT',
        );
      }
      return { incident: existing, idempotentReplay: true };
    }

    const context = await this.resolveEmergencyTripContext({
      actorUserId: params.actorUserId,
      ...(params.input.bookingId ? { bookingId: params.input.bookingId } : {}),
      ...(params.input.journeyId ? { journeyId: params.input.journeyId } : {}),
    });

    const [pref, passengerProfile] = await Promise.all([
      prisma.notificationPreference.findUnique({
        where: { userId: params.actorUserId },
        select: { emergencyContacts: true },
      }),
      prisma.passengerProfile.findUnique({
        where: { userId: params.actorUserId },
        select: { emergencyContactName: true },
      }),
    ]);

    const configuredContactsSummary = {
      preferenceContactsCount: Array.isArray(pref?.emergencyContacts)
        ? pref.emergencyContacts.length
        : 0,
      hasPassengerEmergencyContact: Boolean(passengerProfile?.emergencyContactName),
      externalPoliceDispatched: false,
    };

    const incident = await prisma.$transaction(async (tx) => {
      const created = await tx.sosIncident.create({
        data: {
          triggeredByUserId: params.actorUserId,
          bookingId: context.bookingId,
          journeyId: context.journeyId,
          agencyId: context.agencyId,
          incidentType: params.input.incidentType,
          status: SosIncidentStatus.OPEN,
          latitude: params.input.coordinates?.latitude ?? null,
          longitude: params.input.coordinates?.longitude ?? null,
          accuracyMeters: params.input.coordinates?.accuracyMeters ?? null,
          description: params.input.description ?? null,
          emergencyContactsNotified: configuredContactsSummary,
          idempotencyKey: params.input.idempotencyKey,
        },
      });

      await tx.sosIncidentHistory.create({
        data: {
          incidentId: created.id,
          fromStatus: null,
          toStatus: SosIncidentStatus.OPEN,
          actorUserId: params.actorUserId,
          notes: params.input.description ?? 'SOS incident triggered',
        },
      });

      await recordAuditLog(
        {
          actorId: params.actorUserId,
          agencyId: context.agencyId,
          action: 'sos.triggered',
          entityType: 'SosIncident',
          entityId: created.id,
          metadata: {
            incidentType: created.incidentType,
            bookingId: context.bookingId,
            journeyId: context.journeyId,
            hasCoordinates: params.input.coordinates !== undefined,
          },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return tx.sosIncident.findUniqueOrThrow({
        where: { id: created.id },
        include: { history: { orderBy: { createdAt: 'asc' } } },
      });
    });

    phase5RealtimePublisher.emitSosActivated({
      incidentId: incident.id,
      triggeredByUserId: incident.triggeredByUserId,
      bookingId: incident.bookingId,
      journeyId: incident.journeyId,
      agencyId: incident.agencyId,
      incidentType: incident.incidentType,
      latitude: incident.latitude,
      longitude: incident.longitude,
      ...(params.requestId ? { correlationId: params.requestId } : {}),
    });

    // Notify agency safety managers, platform safety reviewers, and trigger user confirmation
    const safetyReviewerUsers = await prisma.user.findMany({
      where: { isPlatformReviewer: true, isActive: true },
      select: { id: true },
      take: 10,
    });

    const agencyManagers = incident.agencyId
      ? await prisma.agencyMembership.findMany({
          where: {
            agencyId: incident.agencyId,
            isActive: true,
            role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
          },
          select: { userId: true },
        })
      : [];

    const recipientIds = new Set<string>([
      params.actorUserId,
      ...safetyReviewerUsers.map((u) => u.id),
      ...agencyManagers.map((m) => m.userId),
    ]);

    await Promise.all([
      ...Array.from(recipientIds).map((uid) =>
        enqueueUserNotificationDispatch({
          userId: uid,
          eventType: 'SOS_INCIDENT',
          title: `SOS Alert (${incident.incidentType})`,
          body: `SOS incident ${incident.id} opened and queued for safety response.`,
          idempotencyKey: `sos-open:${incident.id}:${uid}`,
          metadata: { incidentId: incident.id, incidentType: incident.incidentType },
          sendEmailIfEnabled: true,
          sendSmsIfEnabled: true,
        }),
      ),
      enqueueSosEscalationJob({ incidentId: incident.id }, env.SOS_ESCALATION_DELAY_SECONDS * 1000),
    ]);

    return { incident, idempotentReplay: false };
  }

  async listMyIncidents(actorUserId: string) {
    return prisma.sosIncident.findMany({
      where: {
        OR: [
          { triggeredByUserId: actorUserId },
          { booking: { passengerUserId: actorUserId } },
          { journey: { driverProfile: { userId: actorUserId } } },
        ],
      },
      include: { history: { orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async getIncidentById(
    actor: { userId: string; isPlatformReviewer: boolean; canManageSos?: boolean },
    incidentId: string,
  ) {
    const incident = await prisma.sosIncident.findUnique({
      where: { id: incidentId },
      include: {
        booking: { select: { passengerUserId: true } },
        journey: { select: { driverProfile: { select: { userId: true } } } },
        history: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!incident) {
      throw new NotFoundError('SOS incident not found', 'SOS_NOT_FOUND');
    }

    const isTriggerUser = incident.triggeredByUserId === actor.userId;
    const isBookingPassenger = incident.booking?.passengerUserId === actor.userId;
    const isJourneyDriver = incident.journey?.driverProfile.userId === actor.userId;
    const isAgencySafety = incident.agencyId
      ? await this.isAgencySafetyManager(actor.userId, incident.agencyId)
      : false;

    if (
      !actor.isPlatformReviewer &&
      !actor.canManageSos &&
      !isTriggerUser &&
      !isBookingPassenger &&
      !isJourneyDriver &&
      !isAgencySafety
    ) {
      throw new ForbiddenError('You do not have access to this SOS incident', 'SOS_ACCESS_DENIED');
    }

    return incident;
  }

  async acknowledgeIncident(params: {
    actor: { userId: string; isPlatformReviewer: boolean; canManageSos?: boolean };
    incidentId: string;
    input: SosActionNotesBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const existing = await prisma.sosIncident.findUnique({ where: { id: params.incidentId } });
    if (!existing) {
      throw new NotFoundError('SOS incident not found', 'SOS_NOT_FOUND');
    }

    const isAgencySafety = existing.agencyId
      ? await this.isAgencySafetyManager(params.actor.userId, existing.agencyId)
      : false;

    if (!params.actor.isPlatformReviewer && !params.actor.canManageSos && !isAgencySafety) {
      throw new ForbiddenError(
        'Only platform safety personnel or authorized agency managers may acknowledge SOS incidents',
        'SOS_ACKNOWLEDGE_DENIED',
      );
    }

    assertValidSosTransition(existing.status, SosIncidentStatus.ACKNOWLEDGED);
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      const inc = await tx.sosIncident.update({
        where: { id: existing.id },
        data: {
          status: SosIncidentStatus.ACKNOWLEDGED,
          acknowledgedByUserId: params.actor.userId,
          acknowledgedAt: now,
        },
        include: { history: { orderBy: { createdAt: 'asc' } } },
      });

      await tx.sosIncidentHistory.create({
        data: {
          incidentId: inc.id,
          fromStatus: existing.status,
          toStatus: SosIncidentStatus.ACKNOWLEDGED,
          actorUserId: params.actor.userId,
          notes: params.input.notes ?? 'Incident acknowledged by safety team',
        },
      });

      await recordAuditLog(
        {
          actorId: params.actor.userId,
          agencyId: existing.agencyId,
          action: 'sos.acknowledged',
          entityType: 'SosIncident',
          entityId: inc.id,
          ipAddress: params.ipAddress ?? null,
          requestId: params.requestId ?? null,
        },
        tx,
      );

      return tx.sosIncident.findUniqueOrThrow({
        where: { id: inc.id },
        include: { history: { orderBy: { createdAt: 'asc' } } },
      });
    });

    phase5RealtimePublisher.emitSosStatusUpdated({
      incidentId: updated.id,
      triggeredByUserId: updated.triggeredByUserId,
      agencyId: updated.agencyId,
      fromStatus: existing.status,
      toStatus: updated.status,
      updatedAt: now.toISOString(),
      ...(params.requestId ? { correlationId: params.requestId } : {}),
    });

    await enqueueUserNotificationDispatch({
      userId: updated.triggeredByUserId,
      eventType: 'SOS_ACKNOWLEDGED',
      title: 'SOS alert acknowledged',
      body: 'Your SOS alert has been acknowledged and is being handled.',
      idempotencyKey: `sos-ack:${updated.id}:${updated.status}`,
      metadata: { incidentId: updated.id },
      sendEmailIfEnabled: true,
      sendSmsIfEnabled: true,
    });

    return updated;
  }

  async escalateIncident(params: {
    actor: { userId: string | null; isPlatformReviewer: boolean; isSystemWorker?: boolean };
    incidentId: string;
    input: SosActionNotesBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const existing = await prisma.sosIncident.findUnique({ where: { id: params.incidentId } });
    if (!existing) {
      throw new NotFoundError('SOS incident not found', 'SOS_NOT_FOUND');
    }

    if (!params.actor.isSystemWorker && params.actor.userId) {
      const isTriggerUser = existing.triggeredByUserId === params.actor.userId;
      const isAgencySafety = existing.agencyId
        ? await this.isAgencySafetyManager(params.actor.userId, existing.agencyId)
        : false;
      if (!params.actor.isPlatformReviewer && !isTriggerUser && !isAgencySafety) {
        throw new ForbiddenError(
          'Not authorized to escalate this SOS incident',
          'SOS_ESCALATE_DENIED',
        );
      }
    }

    if (existing.status === SosIncidentStatus.ESCALATED) {
      return existing;
    }

    assertValidSosTransition(existing.status, SosIncidentStatus.ESCALATED);
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      const inc = await tx.sosIncident.update({
        where: { id: existing.id },
        data: {
          status: SosIncidentStatus.ESCALATED,
          escalatedAt: now,
          escalationCount: { increment: 1 },
        },
      });

      await tx.sosIncidentHistory.create({
        data: {
          incidentId: inc.id,
          fromStatus: existing.status,
          toStatus: SosIncidentStatus.ESCALATED,
          actorUserId: params.actor.userId,
          notes:
            params.input.notes ??
            (params.actor.isSystemWorker
              ? 'Auto-escalated due to unacknowledged timeout'
              : 'Incident escalated'),
        },
      });

      await recordAuditLog(
        {
          actorId: params.actor.userId,
          agencyId: existing.agencyId,
          action: 'sos.escalated',
          entityType: 'SosIncident',
          entityId: inc.id,
          ipAddress: params.ipAddress ?? null,
          requestId: params.requestId ?? null,
        },
        tx,
      );

      return tx.sosIncident.findUniqueOrThrow({
        where: { id: inc.id },
        include: { history: { orderBy: { createdAt: 'asc' } } },
      });
    });

    phase5RealtimePublisher.emitSosStatusUpdated({
      incidentId: updated.id,
      triggeredByUserId: updated.triggeredByUserId,
      agencyId: updated.agencyId,
      fromStatus: existing.status,
      toStatus: updated.status,
      updatedAt: now.toISOString(),
      ...(params.requestId ? { correlationId: params.requestId } : {}),
    });

    return updated;
  }

  async resolveIncident(params: {
    actor: { userId: string; isPlatformReviewer: boolean; canManageSos?: boolean };
    incidentId: string;
    input: ResolveSosBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    if (!params.actor.isPlatformReviewer && !params.actor.canManageSos) {
      throw new ForbiddenError(
        'Only authorized support or platform safety roles may resolve SOS incidents',
        'SOS_RESOLUTION_FORBIDDEN',
      );
    }

    const existing = await prisma.sosIncident.findUnique({ where: { id: params.incidentId } });
    if (!existing) {
      throw new NotFoundError('SOS incident not found', 'SOS_NOT_FOUND');
    }

    const targetStatus = params.input.isFalseAlarm
      ? SosIncidentStatus.FALSE_ALARM
      : SosIncidentStatus.RESOLVED;

    assertValidSosTransition(existing.status, targetStatus);
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      await tx.sosIncident.update({
        where: { id: existing.id },
        data: {
          status: targetStatus,
          resolvedByUserId: params.actor.userId,
          resolvedAt: now,
          resolutionNotes: params.input.resolutionNotes,
        },
      });

      await tx.sosIncidentHistory.create({
        data: {
          incidentId: existing.id,
          fromStatus: existing.status,
          toStatus: targetStatus,
          actorUserId: params.actor.userId,
          notes: params.input.resolutionNotes,
        },
      });

      await recordAuditLog(
        {
          actorId: params.actor.userId,
          agencyId: existing.agencyId,
          action: params.input.isFalseAlarm ? 'sos.marked_false_alarm' : 'sos.resolved',
          entityType: 'SosIncident',
          entityId: existing.id,
          metadata: { resolutionNotes: params.input.resolutionNotes },
          ipAddress: params.ipAddress ?? null,
          requestId: params.requestId ?? null,
        },
        tx,
      );

      return tx.sosIncident.findUniqueOrThrow({
        where: { id: existing.id },
        include: { history: { orderBy: { createdAt: 'asc' } } },
      });
    });

    phase5RealtimePublisher.emitSosStatusUpdated({
      incidentId: updated.id,
      triggeredByUserId: updated.triggeredByUserId,
      agencyId: updated.agencyId,
      fromStatus: existing.status,
      toStatus: updated.status,
      updatedAt: now.toISOString(),
      ...(params.requestId ? { correlationId: params.requestId } : {}),
    });

    await enqueueUserNotificationDispatch({
      userId: updated.triggeredByUserId,
      eventType: 'SOS_RESOLVED',
      title: 'SOS incident updated',
      body: `Your SOS incident ${updated.id} status changed to ${updated.status}.`,
      idempotencyKey: `sos-resolved:${updated.id}:${updated.status}`,
      metadata: { incidentId: updated.id, status: updated.status },
      sendEmailIfEnabled: true,
    });

    return updated;
  }

  async closeIncident(params: {
    actor: { userId: string; isPlatformReviewer: boolean; canManageSos?: boolean };
    incidentId: string;
    input: SosActionNotesBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    if (!params.actor.isPlatformReviewer && !params.actor.canManageSos) {
      throw new ForbiddenError(
        'Only authorized support or platform safety roles may close SOS incidents',
        'SOS_CLOSE_FORBIDDEN',
      );
    }

    const existing = await prisma.sosIncident.findUnique({ where: { id: params.incidentId } });
    if (!existing) {
      throw new NotFoundError('SOS incident not found', 'SOS_NOT_FOUND');
    }

    assertValidSosTransition(existing.status, SosIncidentStatus.CLOSED);
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      await tx.sosIncident.update({
        where: { id: existing.id },
        data: {
          status: SosIncidentStatus.CLOSED,
          closedAt: now,
        },
      });

      await tx.sosIncidentHistory.create({
        data: {
          incidentId: existing.id,
          fromStatus: existing.status,
          toStatus: SosIncidentStatus.CLOSED,
          actorUserId: params.actor.userId,
          notes: params.input.notes ?? 'Incident closed after review',
        },
      });

      await recordAuditLog(
        {
          actorId: params.actor.userId,
          agencyId: existing.agencyId,
          action: 'sos.closed',
          entityType: 'SosIncident',
          entityId: existing.id,
          ipAddress: params.ipAddress ?? null,
          requestId: params.requestId ?? null,
        },
        tx,
      );

      return tx.sosIncident.findUniqueOrThrow({
        where: { id: existing.id },
        include: { history: { orderBy: { createdAt: 'asc' } } },
      });
    });

    phase5RealtimePublisher.emitSosStatusUpdated({
      incidentId: updated.id,
      triggeredByUserId: updated.triggeredByUserId,
      agencyId: updated.agencyId,
      fromStatus: existing.status,
      toStatus: updated.status,
      updatedAt: now.toISOString(),
      ...(params.requestId ? { correlationId: params.requestId } : {}),
    });

    return updated;
  }

  async assignIncident(params: {
    actor: { userId: string; actorRole: string };
    incidentId: string;
    input: AssignSosBody;
    requestId?: string;
    ipAddress?: string;
  }) {
    const [incident, assignee] = await Promise.all([
      prisma.sosIncident.findUnique({ where: { id: params.incidentId } }),
      prisma.user.findUnique({
        where: { id: params.input.assignedToUserId },
        select: { id: true, isActive: true },
      }),
    ]);

    if (!incident) {
      throw new NotFoundError('SOS incident not found', 'SOS_NOT_FOUND');
    }
    if (!assignee || !assignee.isActive) {
      throw new NotFoundError('Target assignee user not found or inactive', 'USER_NOT_FOUND');
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.sosIncident.update({
        where: { id: incident.id },
        data: { assignedToUserId: assignee.id },
        include: { history: { orderBy: { createdAt: 'asc' } } },
      });

      await tx.sosIncidentHistory.create({
        data: {
          incidentId: incident.id,
          fromStatus: incident.status,
          toStatus: incident.status,
          actorUserId: params.actor.userId,
          notes: params.input.notes ?? `Assigned incident handler ${assignee.id}`,
        },
      });

      await recordAdminAction(
        {
          actorUserId: params.actor.userId,
          actorRole: params.actor.actorRole,
          action: 'sos.incident.assigned',
          targetType: 'SosIncident',
          targetId: incident.id,
          reason: params.input.notes ?? `Assigned SOS incident to ${assignee.id}`,
          beforeState: { assignedToUserId: incident.assignedToUserId },
          afterState: { assignedToUserId: assignee.id },
          ipAddress: params.ipAddress ?? null,
          requestId: params.requestId ?? null,
        },
        tx,
      );

      return updated;
    });
  }
}

export const sosService = new SosService();
