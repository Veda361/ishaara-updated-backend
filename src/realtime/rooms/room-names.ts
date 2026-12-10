export type RoomScope =
  'user' | 'driver' | 'agency' | 'journey' | 'booking' | 'conversation' | 'sos';

export const ROOM_BUILDERS = {
  user: (userId: string) => `user:${userId}` as const,
  driver: (driverId: string) => `driver:${driverId}` as const,
  agency: (agencyId: string) => `agency:${agencyId}` as const,
  journey: (journeyId: string) => `journey:${journeyId}` as const,
  booking: (bookingId: string) => `booking:${bookingId}` as const,
  conversation: (conversationId: string) => `conversation:${conversationId}` as const,
  sos: (incidentId: string) => `sos:${incidentId}` as const,
} as const;

const ROOM_PATTERN = /^(user|driver|agency|journey|booking|conversation|sos):([0-9a-fA-F-]{36})$/;

export interface ParsedRoom {
  scope: RoomScope;
  resourceId: string;
}

export function parseRoomName(room: string): ParsedRoom | null {
  const match = ROOM_PATTERN.exec(room);
  if (!match) {
    return null;
  }

  const scope = match[1] as RoomScope | undefined;
  const resourceId = match[2];
  if (!scope || !resourceId) {
    return null;
  }

  return { scope, resourceId };
}
