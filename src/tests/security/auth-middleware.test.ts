import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { SessionVerificationResult } from '../../auth/session.service.js';
import { createRequireAgencyContext } from '../../middleware/agency-context.js';
import { createRequireAuth } from '../../middleware/authentication.js';
import { requireGlobalRole } from '../../middleware/authorization.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { authorizeRoomJoin } from '../../realtime/socket-authorization.js';
import { AGENCY_ROLES, GLOBAL_ROLES } from '../../shared/constants/roles.js';
import { sendSuccess } from '../../shared/utils/response.js';

const USER_ID = '22222222-2222-4222-8222-222222222222';
const AGENCY_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_AGENCY_ID = '44444444-4444-4444-8444-444444444444';

function buildSession(
  overrides: Partial<SessionVerificationResult['user']> = {},
): SessionVerificationResult {
  return {
    user: {
      id: USER_ID,
      email: 'user@ishaara.local',
      emailVerified: true,
      name: 'Test User',
      phoneNumber: '+919876543210',
      phoneNumberVerified: true,
      globalRole: GLOBAL_ROLES.PASSENGER,
      accountStatus: 'ACTIVE',
      isActive: true,
      isPlatformReviewer: false,
      ...overrides,
    },
    session: {
      id: '55555555-5555-4555-8555-555555555555',
      userId: USER_ID,
      expiresAt: new Date(Date.now() + 3600_000),
      token: 'session-token',
    },
  };
}

describe('Authentication, authorization, and agency isolation security controls', () => {
  it('rejects unauthenticated requests with 401 and inactive accounts with 403', async () => {
    const app = express();

    app.get(
      '/protected-unauth',
      createRequireAuth(() => Promise.resolve(null)),
      (_req, res) => sendSuccess(res, {}),
    );
    app.get(
      '/protected-inactive',
      createRequireAuth(() => Promise.resolve(buildSession({ isActive: false }))),
      (_req, res) => sendSuccess(res, {}),
    );
    app.use(errorHandler);

    const unauthRes = await request(app).get('/protected-unauth');
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.body.error.code).toBe('UNAUTHORIZED');

    const inactiveRes = await request(app).get('/protected-inactive');
    expect(inactiveRes.status).toBe(403);
    expect(inactiveRes.body.error.code).toBe('ACCOUNT_INACTIVE');
  });

  it('enforces global role authorization on protected routes', async () => {
    const app = express();
    const authMiddleware = createRequireAuth(() =>
      Promise.resolve(buildSession({ globalRole: GLOBAL_ROLES.PASSENGER })),
    );

    app.get(
      '/driver-only',
      authMiddleware,
      requireGlobalRole(GLOBAL_ROLES.INDIVIDUAL_DRIVER),
      (_req, res) => sendSuccess(res, {}),
    );
    app.get(
      '/passenger-only',
      authMiddleware,
      requireGlobalRole(GLOBAL_ROLES.PASSENGER),
      (_req, res) => sendSuccess(res, { ok: true }),
    );
    app.use(errorHandler);

    const deniedRes = await request(app).get('/driver-only');
    expect(deniedRes.status).toBe(403);
    expect(deniedRes.body.error.code).toBe('FORBIDDEN');

    const allowedRes = await request(app).get('/passenger-only');
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.body.data.ok).toBe(true);
  });

  it('enforces tenant isolation for agency-scoped endpoints', async () => {
    const app = express();
    const authMiddleware = createRequireAuth(() => Promise.resolve(buildSession()));
    const agencyMiddleware = createRequireAgencyContext([AGENCY_ROLES.AGENCY_OWNER], {
      findActiveMembership: (userId, agencyId) => {
        if (userId === USER_ID && agencyId === AGENCY_ID) {
          return Promise.resolve({
            membershipId: '66666666-6666-4666-8666-666666666666',
            agencyId: AGENCY_ID,
            role: AGENCY_ROLES.AGENCY_OWNER,
          });
        }
        return Promise.resolve(null);
      },
    });

    app.get('/agencies/:agencyId/fleet', authMiddleware, agencyMiddleware, (req, res) => {
      sendSuccess(res, { agencyContext: req.agencyContext });
    });
    app.use(errorHandler);

    const crossAgencyRes = await request(app).get(`/agencies/${OTHER_AGENCY_ID}/fleet`);
    expect(crossAgencyRes.status).toBe(403);

    const ownAgencyRes = await request(app).get(`/agencies/${AGENCY_ID}/fleet`);
    expect(ownAgencyRes.status).toBe(200);
    expect(ownAgencyRes.body.data.agencyContext.agencyId).toBe(AGENCY_ID);
  });

  it('enforces fail-closed Socket.IO room authorization', async () => {
    const user = buildSession().user;
    const store = {
      isDriverOwner: () => Promise.resolve(false),
      isAgencyMember: (_userId: string, agencyId: string) =>
        Promise.resolve(agencyId === AGENCY_ID),
    };

    expect(await authorizeRoomJoin(user, `user:${USER_ID}`, store)).toEqual({ allowed: true });
    expect((await authorizeRoomJoin(user, `user:${OTHER_AGENCY_ID}`, store)).allowed).toBe(false);
    expect(await authorizeRoomJoin(user, `agency:${AGENCY_ID}`, store)).toEqual({ allowed: true });
    expect((await authorizeRoomJoin(user, `agency:${OTHER_AGENCY_ID}`, store)).allowed).toBe(false);
    expect((await authorizeRoomJoin(user, 'invalid-room', store)).allowed).toBe(false);
  });
});
