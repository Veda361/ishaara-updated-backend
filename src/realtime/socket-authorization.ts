import type { AuthenticatedUser } from '../auth/session.service.js';
import { prisma } from '../config/database.js';
import { AgencyRole, BookingStatus } from '../generated/prisma/enums.js';
import { parseRoomName } from './rooms/room-names.js';

export interface RoomAuthorizationResult {
  allowed: boolean;
  reason?: string;
}

export interface RoomAuthorizationStore {
  isDriverOwner(userId: string, driverProfileId: string): Promise<boolean>;
  isAgencyMember(userId: string, agencyId: string): Promise<boolean>;
  isBookingParticipant?(userId: string, bookingId: string): Promise<boolean>;
  isJourneyParticipant?(userId: string, journeyId: string): Promise<boolean>;
  isConversationParticipant?(userId: string, conversationId: string): Promise<boolean>;
  isSosAuthorized?(user: AuthenticatedUser, incidentId: string): Promise<boolean>;
}

const defaultRoomAuthorizationStore: RoomAuthorizationStore = {
  async isDriverOwner(userId: string, driverProfileId: string): Promise<boolean> {
    const profile = await prisma.driverProfile.findFirst({
      where: { id: driverProfileId, userId },
      select: { id: true },
    });
    return profile !== null;
  },

  async isAgencyMember(userId: string, agencyId: string): Promise<boolean> {
    const membership = await prisma.agencyMembership.findFirst({
      where: { agencyId, userId, isActive: true },
      select: { id: true },
    });
    return membership !== null;
  },

  async isBookingParticipant(userId: string, bookingId: string): Promise<boolean> {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        passengerUserId: true,
        agencyId: true,
        journey: {
          select: {
            driverProfile: { select: { userId: true } },
          },
        },
      },
    });
    if (!booking) {
      return false;
    }
    if (booking.passengerUserId === userId || booking.journey.driverProfile.userId === userId) {
      return true;
    }
    if (!booking.agencyId) {
      return false;
    }
    const adminMembership = await prisma.agencyMembership.findFirst({
      where: {
        agencyId: booking.agencyId,
        userId,
        isActive: true,
        role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
      },
      select: { id: true },
    });
    return adminMembership !== null;
  },

  async isJourneyParticipant(userId: string, journeyId: string): Promise<boolean> {
    const journey = await prisma.journeyOffer.findUnique({
      where: { id: journeyId },
      select: {
        agencyId: true,
        driverProfile: { select: { userId: true } },
      },
    });
    if (!journey) {
      return false;
    }
    if (journey.driverProfile.userId === userId) {
      return true;
    }
    if (journey.agencyId) {
      const agencyAdmin = await prisma.agencyMembership.findFirst({
        where: {
          agencyId: journey.agencyId,
          userId,
          isActive: true,
          role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
        },
        select: { id: true },
      });
      if (agencyAdmin) {
        return true;
      }
    }
    const activeBooking = await prisma.booking.findFirst({
      where: {
        journeyId,
        passengerUserId: userId,
        status: {
          in: [BookingStatus.PENDING, BookingStatus.ACCEPTED, BookingStatus.CONFIRMED],
        },
      },
      select: { id: true },
    });
    return activeBooking !== null;
  },

  async isConversationParticipant(userId: string, conversationId: string): Promise<boolean> {
    const participant = await prisma.conversationParticipant.findUnique({
      where: {
        conversationId_userId: { conversationId, userId },
      },
      select: { id: true },
    });
    return participant !== null;
  },

  async isSosAuthorized(user: AuthenticatedUser, incidentId: string): Promise<boolean> {
    if (user.isPlatformReviewer) {
      return true;
    }

    const incident = await prisma.sosIncident.findUnique({
      where: { id: incidentId },
      select: {
        triggeredByUserId: true,
        agencyId: true,
        booking: { select: { passengerUserId: true } },
        journey: { select: { driverProfile: { select: { userId: true } } } },
      },
    });
    if (!incident) {
      return false;
    }

    if (
      incident.triggeredByUserId === user.id ||
      incident.booking?.passengerUserId === user.id ||
      incident.journey?.driverProfile.userId === user.id
    ) {
      return true;
    }

    if (!incident.agencyId) {
      return false;
    }

    const safetyAdmin = await prisma.agencyMembership.findFirst({
      where: {
        agencyId: incident.agencyId,
        userId: user.id,
        isActive: true,
        role: { in: [AgencyRole.AGENCY_OWNER, AgencyRole.AGENCY_MANAGER] },
      },
      select: { id: true },
    });
    return safetyAdmin !== null;
  },
};

/**
 * Fail-closed room authorization gate.
 * Clients may never join arbitrary rooms by supplying unverified IDs.
 */
export async function authorizeRoomJoin(
  user: AuthenticatedUser,
  room: string,
  store: RoomAuthorizationStore = defaultRoomAuthorizationStore,
): Promise<RoomAuthorizationResult> {
  const parsed = parseRoomName(room);
  if (!parsed) {
    return { allowed: false, reason: 'Invalid room format' };
  }

  switch (parsed.scope) {
    case 'user':
      return parsed.resourceId === user.id
        ? { allowed: true }
        : { allowed: false, reason: 'Cannot join another user room' };

    case 'driver': {
      const ownsProfile = await store.isDriverOwner(user.id, parsed.resourceId);
      return ownsProfile
        ? { allowed: true }
        : { allowed: false, reason: 'User does not own requested driver room' };
    }

    case 'agency': {
      const member = await store.isAgencyMember(user.id, parsed.resourceId);
      return member
        ? { allowed: true }
        : { allowed: false, reason: 'User is not an active member of requested agency' };
    }

    case 'booking': {
      if (!store.isBookingParticipant) {
        return {
          allowed: false,
          reason: 'Booking room authorization store not configured',
        };
      }
      const allowed = await store.isBookingParticipant(user.id, parsed.resourceId);
      return allowed
        ? { allowed: true }
        : { allowed: false, reason: 'User is not authorized for requested booking room' };
    }

    case 'journey': {
      if (!store.isJourneyParticipant) {
        return {
          allowed: false,
          reason: 'Journey room authorization store not configured',
        };
      }
      const allowed = await store.isJourneyParticipant(user.id, parsed.resourceId);
      return allowed
        ? { allowed: true }
        : { allowed: false, reason: 'User is not authorized for requested journey room' };
    }

    case 'conversation': {
      if (!store.isConversationParticipant) {
        return {
          allowed: false,
          reason: 'Conversation room authorization store not configured',
        };
      }
      const allowed = await store.isConversationParticipant(user.id, parsed.resourceId);
      return allowed
        ? { allowed: true }
        : { allowed: false, reason: 'User is not a participant of this conversation' };
    }

    case 'sos': {
      if (!store.isSosAuthorized) {
        return {
          allowed: false,
          reason: 'SOS room authorization store not configured',
        };
      }
      const allowed = await store.isSosAuthorized(user, parsed.resourceId);
      return allowed
        ? { allowed: true }
        : { allowed: false, reason: 'User is not authorized for requested SOS room' };
    }
  }
}
