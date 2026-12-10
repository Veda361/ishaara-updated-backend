import type { RequestHandler } from 'express';
import { toNodeHandler } from 'better-auth/node';
import { auth } from './better-auth.js';

/**
 * Better Auth HTTP handler mounted before express.json() so Better Auth
 * parses request streams directly according to its Express 5 guide.
 */
export const betterAuthNodeHandler: RequestHandler = (req, res, next) => {
  const handler = toNodeHandler(auth);
  void handler(req, res).catch(next);
};

