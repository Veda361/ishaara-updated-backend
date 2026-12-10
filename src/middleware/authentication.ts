import { createAuthenticateSessionMiddleware } from '../auth/auth.middleware.js';
import type { SessionResolver } from '../auth/session.service.js';

export function createRequireAuth(resolver?: SessionResolver) {
  return createAuthenticateSessionMiddleware(resolver);
}

export const requireAuth = createRequireAuth();

