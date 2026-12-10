import type { AuthenticatedUser } from '../auth/session.service.js';
import { prisma } from '../config/database.js';
import { parseRoomName } from './rooms/room-names.js';

export interface RoomAuthorizationResult {
  allowed: boolean;
  reason?: string;
}

export interface RoomAuthorizationStore {
  isDriverOwner(userId: string, driverProfileId: string): Promise<boolean>;
  isAgencyMember(userId: string, agencyId: string): Promise<boolean>;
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

    case 'journey':
    case 'booking':
    case 'sos':
      return {
        allowed: false,
        reason: `Room scope "${parsed.scope}" authorization will be enabled when its domain module is implemented`,
      };
  }
}

