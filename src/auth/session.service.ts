import type { IncomingHttpHeaders } from 'node:http';
import { fromNodeHeaders } from 'better-auth/node';
import {
  ACCOUNT_STATUSES,
  GLOBAL_ROLES,
  type AccountStatus,
  type GlobalRole,
} from '../shared/constants/roles.js';
import type { PlatformRole } from '../generated/prisma/enums.js';
import { authConfig } from '../config/auth.js';
import type { PlatformPermission } from './permissions/platform-permissions.js';
import { auth } from './better-auth.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string;
  phoneNumber: string | null;
  phoneNumberVerified: boolean;
  globalRole: GlobalRole;
  accountStatus: AccountStatus;
  isActive: boolean;
  isPlatformReviewer: boolean;
  platformRoles?: readonly PlatformRole[];
  platformPermissions?: readonly PlatformPermission[];
}

export interface AuthenticatedSession {
  id: string;
  userId: string;
  expiresAt: Date;
  token: string;
}

export interface SessionVerificationResult {
  user: AuthenticatedUser;
  session: AuthenticatedSession;
}

export type SessionResolver = (
  headers: IncomingHttpHeaders,
) => Promise<SessionVerificationResult | null>;

export const resolveSessionFromHeaders: SessionResolver = async (
  headers: IncomingHttpHeaders,
): Promise<SessionVerificationResult | null> => {
  const result = await auth.api.getSession({
    headers: fromNodeHeaders(headers),
    ...(!authConfig.cookieCacheEnabled ? { query: { disableCookieCache: true } } : {}),
  });

  if (!result) {
    return null;
  }

  const rawUser = result.user as typeof result.user & {
    phoneNumber?: string | null;
    phoneNumberVerified?: boolean;
    globalRole?: GlobalRole;
    accountStatus?: AccountStatus;
    isActive?: boolean;
    isPlatformReviewer?: boolean;
  };

  return {
    user: {
      id: rawUser.id,
      email: rawUser.email,
      emailVerified: rawUser.emailVerified,
      name: rawUser.name,
      phoneNumber: rawUser.phoneNumber ?? null,
      phoneNumberVerified: Boolean(rawUser.phoneNumberVerified),
      globalRole: rawUser.globalRole ?? GLOBAL_ROLES.PASSENGER,
      accountStatus: rawUser.accountStatus ?? ACCOUNT_STATUSES.ACTIVE,
      isActive: rawUser.isActive ?? true,
      isPlatformReviewer: Boolean(rawUser.isPlatformReviewer),
    },
    session: {
      id: result.session.id,
      userId: result.session.userId,
      expiresAt: result.session.expiresAt,
      token: result.session.token,
    },
  };
};
