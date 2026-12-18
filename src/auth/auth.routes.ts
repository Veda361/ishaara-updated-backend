import type { RequestHandler } from 'express';
import { toNodeHandler } from 'better-auth/node';
import { auth, type AuthInstance } from './better-auth.js';

/**
 * Better Auth HTTP handler mounted before express.json() so Better Auth
 * parses request streams directly according to its Express 5 guide.
 */
export function createBetterAuthNodeHandler(authInstance: AuthInstance = auth): RequestHandler {
  const handler = toNodeHandler(authInstance);
  return (req, res, next) => {
    void handler(req, res).catch(next);
  };
}

export const betterAuthNodeHandler: RequestHandler = createBetterAuthNodeHandler(auth);
