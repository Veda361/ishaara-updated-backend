import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { fromNodeHeaders } from 'better-auth/node';
import { hashPassword } from 'better-auth/crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import { createBetterAuthNodeHandler } from '../../auth/auth.routes.js';
import { createAuthInstance } from '../../auth/better-auth.js';
import { otpService } from '../../auth/otp/otp.service.js';
import {
  PlatformAdminPasswordService,
  resetPlatformAdminAccountThrottleForTests,
  type PlatformAdminRoleRecord,
  type PlatformAdminUserRecord,
} from '../../auth/platform-admin-password.service.js';
import type { SessionResolver } from '../../auth/session.service.js';
import { prisma } from '../../config/database.js';
import { AccountStatus, PlatformRole } from '../../generated/prisma/enums.js';
import { adminService } from '../../modules/admin/admin.service.js';
import { ACCOUNT_STATUSES, GLOBAL_ROLES } from '../../shared/constants/roles.js';

interface StoredSession {
  id: string;
  userId: string;
  token: string;
  expiresAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const TRUSTED_ADMIN_ORIGIN = 'http://localhost:3000';

function extractCookiePair(setCookiesHeader: unknown, cookiePrefix = 'ishaara.session_token='): string {
  const list = Array.isArray(setCookiesHeader) ? (setCookiesHeader as string[]) : [];
  const match = list.find((entry) => entry.includes(cookiePrefix));
  if (!match) {
    throw new Error(`Expected Set-Cookie containing ${cookiePrefix}`);
  }
  const pair = match.split(';')[0];
  if (!pair) {
    throw new Error('Malformed Set-Cookie header');
  }
  return pair;
}
const ADMIN_USER_ID = '11111111-1111-4111-8111-111111111111';
const DISABLED_ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const PASSENGER_USER_ID = '33333333-3333-4333-8333-333333333333';
const REVIEWER_ONLY_ID = '44444444-4444-4444-8444-444444444444';
const VALID_TEST_PASSPHRASE = 'test-only-admin-passphrase';

describe('Platform Admin Temporary Password-Only Authentication', () => {
  let adminPasswordHash: string;
  let usersByEmail: Map<string, PlatformAdminUserRecord>;
  let usersById: Map<string, PlatformAdminUserRecord>;
  let rolesByUserId: Map<string, PlatformAdminRoleRecord[]>;
  let sessionsByToken: Map<string, StoredSession>;
  let auditEvents: Array<Record<string, unknown>>;

  beforeEach(async () => {
    resetPlatformAdminAccountThrottleForTests();
    adminPasswordHash = await hashPassword(VALID_TEST_PASSPHRASE);

    const now = new Date();
    const activeAdmin: PlatformAdminUserRecord = {
      id: ADMIN_USER_ID,
      name: 'Primary Platform Admin',
      email: 'admin@ishaara.test',
      emailVerified: true,
      image: null,
      phoneNumber: '+919876543210',
      phoneNumberVerified: true,
      globalRole: GLOBAL_ROLES.PASSENGER,
      accountStatus: AccountStatus.ACTIVE,
      isActive: true,
      isPlatformReviewer: false,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const disabledAdmin: PlatformAdminUserRecord = {
      id: DISABLED_ADMIN_ID,
      name: 'Suspended Admin',
      email: 'disabled-admin@ishaara.test',
      emailVerified: true,
      image: null,
      phoneNumber: '+919876543212',
      phoneNumberVerified: true,
      globalRole: GLOBAL_ROLES.PASSENGER,
      accountStatus: AccountStatus.SUSPENDED,
      isActive: false,
      isPlatformReviewer: false,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const regularPassenger: PlatformAdminUserRecord = {
      id: PASSENGER_USER_ID,
      name: 'Regular Passenger',
      email: 'passenger@ishaara.test',
      emailVerified: true,
      image: null,
      phoneNumber: '+919876543213',
      phoneNumberVerified: true,
      globalRole: GLOBAL_ROLES.PASSENGER,
      accountStatus: AccountStatus.ACTIVE,
      isActive: true,
      isPlatformReviewer: false,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const reviewerOnlyUser: PlatformAdminUserRecord = {
      id: REVIEWER_ONLY_ID,
      name: 'Reviewer Only',
      email: 'reviewer@ishaara.test',
      emailVerified: true,
      image: null,
      phoneNumber: '+919876543214',
      phoneNumberVerified: true,
      globalRole: GLOBAL_ROLES.PASSENGER,
      accountStatus: AccountStatus.ACTIVE,
      isActive: true,
      isPlatformReviewer: true,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    usersByEmail = new Map([
      [activeAdmin.email, activeAdmin],
      [disabledAdmin.email, disabledAdmin],
      [regularPassenger.email, regularPassenger],
      [reviewerOnlyUser.email, reviewerOnlyUser],
    ]);
    usersById = new Map(
      Array.from(usersByEmail.values()).map((user) => [user.id, user]),
    );

    rolesByUserId = new Map([
      [activeAdmin.id, [{ role: PlatformRole.PLATFORM_ADMIN, permissions: [] }]],
      [disabledAdmin.id, [{ role: PlatformRole.PLATFORM_ADMIN, permissions: [] }]],
      [regularPassenger.id, []],
      [reviewerOnlyUser.id, [{ role: PlatformRole.PLATFORM_REVIEWER, permissions: [] }]],
    ]);

    sessionsByToken = new Map();
    auditEvents = [];

    vi.spyOn(prisma.session, 'create').mockImplementation(((args: {
      data: Partial<StoredSession> & { userId: string; token: string; expiresAt: Date };
    }) => {
      const record: StoredSession = {
        id: args.data.id ?? randomUUID(),
        userId: args.data.userId,
        token: args.data.token,
        expiresAt: args.data.expiresAt,
        ipAddress: args.data.ipAddress ?? null,
        userAgent: args.data.userAgent ?? null,
        createdAt: args.data.createdAt ?? new Date(),
        updatedAt: args.data.updatedAt ?? new Date(),
      };
      sessionsByToken.set(record.token, record);
      return Promise.resolve(record);
    }) as never);

    const extractFilter = (val: unknown): string | undefined => {
      if (typeof val === 'string') {
        return val;
      }
      if (
        val &&
        typeof val === 'object' &&
        'equals' in val &&
        typeof (val as { equals?: unknown }).equals === 'string'
      ) {
        return (val as { equals: string }).equals;
      }
      return undefined;
    };

    const resolveSessionRecord = (where?: { id?: unknown; token?: unknown }) => {
      const tokenVal = extractFilter(where?.token);
      if (tokenVal) {
        return sessionsByToken.get(tokenVal);
      }
      const idVal = extractFilter(where?.id);
      if (idVal) {
        return Array.from(sessionsByToken.values()).find((s) => s.id === idVal);
      }
      return undefined;
    };

    vi.spyOn(prisma.user, 'findFirst').mockImplementation(((args: {
      where?: { id?: unknown; email?: unknown };
    }) => {
      const idVal = extractFilter(args.where?.id);
      if (idVal) {
        return Promise.resolve(usersById.get(idVal) ?? null);
      }
      const emailVal = extractFilter(args.where?.email)?.toLowerCase();
      if (emailVal) {
        return Promise.resolve(usersByEmail.get(emailVal) ?? null);
      }
      return Promise.resolve(null);
    }) as never);

    vi.spyOn(prisma.user, 'findUnique').mockImplementation(((args: {
      where?: { id?: unknown; email?: unknown };
    }) => {
      const idVal = extractFilter(args.where?.id);
      if (idVal) {
        return Promise.resolve(usersById.get(idVal) ?? null);
      }
      const emailVal = extractFilter(args.where?.email)?.toLowerCase();
      if (emailVal) {
        return Promise.resolve(usersByEmail.get(emailVal) ?? null);
      }
      return Promise.resolve(null);
    }) as never);

    vi.spyOn(prisma.session, 'findUnique').mockImplementation(((args: {
      where: { id?: unknown; token?: unknown };
      include?: { user?: unknown };
      select?: { user?: unknown };
    }) => {
      const found = resolveSessionRecord(args.where);
      if (!found) {
        return Promise.resolve(null);
      }
      if (args.include?.user || args.select?.user) {
        const user = usersById.get(found.userId) ?? null;
        if (!user) {
          return Promise.resolve(null);
        }
        return Promise.resolve({ ...found, user });
      }
      return Promise.resolve(found);
    }) as never);

    vi.spyOn(prisma.session, 'findFirst').mockImplementation(((args: {
      where: { token?: unknown; id?: unknown };
      include?: { user?: unknown };
      select?: { user?: unknown };
    }) => {
      const found = resolveSessionRecord(args.where);
      if (!found) {
        return Promise.resolve(null);
      }
      if (args.include?.user || args.select?.user) {
        const user = usersById.get(found.userId) ?? null;
        if (!user) {
          return Promise.resolve(null);
        }
        return Promise.resolve({ ...found, user });
      }
      return Promise.resolve(found);
    }) as never);

    vi.spyOn(prisma.session, 'findMany').mockImplementation(((args?: {
      where?: { userId?: unknown; token?: unknown; id?: unknown };
    }) => {
      const userIdVal = extractFilter(args?.where?.userId);
      const tokenVal = extractFilter(args?.where?.token);
      const idVal = extractFilter(args?.where?.id);
      const results = Array.from(sessionsByToken.values()).filter((s) => {
        const matchUser = !userIdVal || s.userId === userIdVal;
        const matchToken = !tokenVal || s.token === tokenVal;
        const matchId = !idVal || s.id === idVal;
        return matchUser && matchToken && matchId;
      });
      return Promise.resolve(results);
    }) as never);

    vi.spyOn(prisma.account, 'findMany').mockResolvedValue([] as never);

    vi.spyOn(prisma.session, 'delete').mockImplementation(((args: {
      where: { token?: unknown; id?: unknown };
    }) => {
      const existing = resolveSessionRecord(args.where);
      if (existing) {
        sessionsByToken.delete(existing.token);
        return Promise.resolve(existing);
      }
      return Promise.resolve(null);
    }) as never);

    vi.spyOn(prisma.session, 'deleteMany').mockImplementation(((args?: {
      where?: { userId?: unknown; id?: unknown; token?: unknown };
    }) => {
      let deleted = 0;
      const userIdVal = extractFilter(args?.where?.userId);
      const idVal = extractFilter(args?.where?.id);
      const tokenVal = extractFilter(args?.where?.token);
      for (const [token, session] of sessionsByToken.entries()) {
        const matchUser = !userIdVal || session.userId === userIdVal;
        const matchId = !idVal || session.id === idVal;
        const matchToken = !tokenVal || session.token === tokenVal;
        if (matchUser && matchId && matchToken) {
          sessionsByToken.delete(token);
          deleted += 1;
        }
      }
      return Promise.resolve({ count: deleted });
    }) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createTestSetup(options?: {
    environment?: 'development' | 'test' | 'production';
    enabled?: boolean;
    adminEmail?: string;
    useSecureCookies?: boolean;
    rateLimit?: number;
  }) {
    const service = new PlatformAdminPasswordService({
      getEnvironment: () => options?.environment ?? 'development',
      isEnabled: () => options?.enabled ?? true,
      getPasswordHash: () => adminPasswordHash,
      getConfiguredAdminEmail: () => options?.adminEmail ?? 'admin@ishaara.test',
      findUserByEmail: (email) => Promise.resolve(usersByEmail.get(email) ?? null),
      findActiveRoleAssignments: (userId) =>
        Promise.resolve(rolesByUserId.get(userId) ?? []),
      auditLog: (entry) => {
        auditEvents.push({ ...entry });
        return Promise.resolve();
      },
    });

    const authInstance = createAuthInstance({
      useSecureCookies: options?.useSecureCookies ?? false,
      trustedOrigins: [TRUSTED_ADMIN_ORIGIN],
      platformAdminService: service,
    });

    const sessionResolver: SessionResolver = async (headers: IncomingHttpHeaders) => {
      const result = await authInstance.api.getSession({
        headers: fromNodeHeaders(headers),
        query: { disableCookieCache: true },
      });
      if (!result) {
        return null;
      }
      const user = usersById.get(result.user.id);
      if (!user) {
        return null;
      }
      const assignments = rolesByUserId.get(user.id) ?? [];
      return {
        user: {
          id: user.id,
          email: user.email,
          emailVerified: user.emailVerified,
          name: user.name,
          phoneNumber: user.phoneNumber,
          phoneNumberVerified: user.phoneNumberVerified,
          globalRole: GLOBAL_ROLES.PASSENGER,
          accountStatus: user.accountStatus,
          isActive: user.isActive,
          isPlatformReviewer: user.isPlatformReviewer,
          platformRoles: assignments.map((a) => a.role),
        },
        session: {
          id: result.session.id,
          userId: result.session.userId,
          expiresAt: result.session.expiresAt,
          token: result.session.token,
        },
      };
    };

    const app = createApp({
      environment: options?.environment ?? 'development',
      mountBetterAuth: true,
      betterAuthHandler: createBetterAuthNodeHandler(authInstance),
      platformAdminAuthRateLimit: options?.rateLimit ?? 50,
      sessionResolver,
      checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
      checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
    });

    return { app, authInstance };
  }

  it('authenticates valid password-only PLATFORM_ADMIN independently of OTP and sets secure HttpOnly cookies', async () => {
    const otpSpy = vi.spyOn(otpService, 'dispatchLoginOtp');
    vi.spyOn(adminService, 'getPlatformOverview').mockResolvedValueOnce({
      totalUsers: 5,
    } as never);

    const { app } = createTestSetup({ useSecureCookies: false });

    const res = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.user.email).toBe('admin@ishaara.test');
    expect(JSON.stringify(res.body)).not.toContain(VALID_TEST_PASSPHRASE);
    expect(JSON.stringify(res.body)).not.toContain(adminPasswordHash);
    expect(otpSpy).not.toHaveBeenCalled();

    const setCookies = res.headers['set-cookie'] as unknown as string[];
    expect(Array.isArray(setCookies)).toBe(true);
    const sessionCookie = setCookies.find((c) => c.includes('ishaara.session_token='));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('SameSite=Lax');
    expect(sessionCookie).toContain('Path=/');

    const cookiePair = extractCookiePair(res.headers['set-cookie']);
    const adminOverviewRes = await request(app)
      .get('/api/v1/admin/overview')
      .set('Cookie', cookiePair);
    expect(adminOverviewRes.status).toBe(200);

    expect(
      auditEvents.some(
        (e) =>
          e['action'] === 'platform_admin.password_auth.succeeded' &&
          e['actorId'] === ADMIN_USER_ID,
      ),
    ).toBe(true);
  });

  it('sets Secure and __Secure- prefixed session cookie when HTTPS secure cookies are enabled', async () => {
    const { app } = createTestSetup({ useSecureCookies: true });

    const res = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });

    expect(res.status).toBe(200);
    const setCookies = res.headers['set-cookie'] as unknown as string[];
    const sessionCookie = setCookies.find((c) => c.includes('__Secure-ishaara.session_token='));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('Secure');
    expect(sessionCookie).toContain('SameSite=Lax');
  });

  it('rejects any wrong password, mismatched email, or unknown configured account with generic 401 INVALID_CREDENTIALS and never logs passwords', async () => {
    const { app } = createTestSetup();

    const badPassRes = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: 'WrongPassword123!',
      });

    expect(badPassRes.status).toBe(401);
    expect(badPassRes.body.code).toBe('INVALID_CREDENTIALS');
    expect(badPassRes.body.message).toBe('Invalid password');
    expect(badPassRes.headers['set-cookie']).toBeUndefined();

    const wrongEmailRes = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        email: 'other@ishaara.test',
        password: VALID_TEST_PASSPHRASE,
      });

    expect(wrongEmailRes.status).toBe(401);
    expect(wrongEmailRes.body.code).toBe('INVALID_CREDENTIALS');

    const { app: unknownApp } = createTestSetup({ adminEmail: 'unknown-admin@ishaara.test' });
    const unknownRes = await request(unknownApp)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });

    expect(unknownRes.status).toBe(401);
    expect(unknownRes.body.code).toBe('INVALID_CREDENTIALS');
    expect(sessionsByToken.size).toBe(0);
    expect(JSON.stringify(auditEvents)).not.toContain('WrongPassword123!');
    expect(JSON.stringify(auditEvents)).not.toContain(VALID_TEST_PASSPHRASE);
  });

  it('rejects disabled/suspended admin accounts with 403 ACCOUNT_INACTIVE and creates no session', async () => {
    const { app } = createTestSetup({ adminEmail: 'disabled-admin@ishaara.test' });

    const res = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACCOUNT_INACTIVE');
    expect(sessionsByToken.size).toBe(0);
  });

  it('rejects non-admin accounts and reviewer-only accounts lacking PLATFORM_ADMIN role', async () => {
    const { app: passengerApp } = createTestSetup({ adminEmail: 'passenger@ishaara.test' });
    const passengerRes = await request(passengerApp)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });

    expect(passengerRes.status).toBe(403);
    expect(passengerRes.body.code).toBe('PLATFORM_ADMIN_REQUIRED');
    expect(sessionsByToken.size).toBe(0);

    const { app: reviewerApp } = createTestSetup({ adminEmail: 'reviewer@ishaara.test' });
    const reviewerRes = await request(reviewerApp)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });

    expect(reviewerRes.status).toBe(403);
    expect(reviewerRes.body.code).toBe('PLATFORM_ADMIN_REQUIRED');
    expect(sessionsByToken.size).toBe(0);
  });

  it('does not expose public registration endpoints when password auth is active', async () => {
    const { app } = createTestSetup();

    const betterAuthSignUp = await request(app)
      .post('/api/v1/auth/sign-up/email')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        name: 'Rogue Admin',
        email: 'rogue@ishaara.test',
        password: 'Password123!',
      });
    expect([400, 403, 404]).toContain(betterAuthSignUp.status);
    expect(sessionsByToken.size).toBe(0);

    const customSignUp = await request(app)
      .post('/api/v1/auth/platform-admin/sign-up')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        email: 'rogue@ishaara.test',
        password: 'Password123!',
      });
    expect(customSignUp.status).toBe(404);
  });

  it('enforces strict Origin and CSRF protections against untrusted origins, cross-site fetches, form posts, and cookie requests without Origin', async () => {
    const { app } = createTestSetup();

    const badOriginRes = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', 'https://evil.example')
      .send({
        password: VALID_TEST_PASSPHRASE,
      });
    expect(badOriginRes.status).toBe(403);
    expect(badOriginRes.body.error.code).toBe('CORS_DENIED');

    const nullOriginRes = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', 'null')
      .send({
        password: VALID_TEST_PASSPHRASE,
      });
    expect(nullOriginRes.status).toBe(403);
    expect(['CORS_DENIED', 'MISSING_OR_NULL_ORIGIN']).toContain(
      nullOriginRes.body.code ?? nullOriginRes.body.error?.code,
    );

    const badRefererRes = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Referer', 'https://attacker.example/csrf.html')
      .send({
        password: VALID_TEST_PASSPHRASE,
      });
    expect(badRefererRes.status).toBe(403);
    expect(badRefererRes.body.code).toBe('INVALID_ORIGIN');

    const crossSiteRes = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Sec-Fetch-Site', 'cross-site')
      .set('Sec-Fetch-Mode', 'navigate')
      .send({
        password: VALID_TEST_PASSPHRASE,
      });
    expect(crossSiteRes.status).toBe(403);

    const formPostRes = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(`password=${encodeURIComponent(VALID_TEST_PASSPHRASE)}`);
    expect(formPostRes.status).toBe(415);
    expect(['UNSUPPORTED_MEDIA_TYPE', 'CSRF_INVALID_CONTENT_TYPE']).toContain(
      formPostRes.body.code,
    );

    const cookieWithoutOriginRes = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Cookie', 'ishaara.session_token=stale')
      .send({
        password: VALID_TEST_PASSPHRASE,
      });
    expect(cookieWithoutOriginRes.status).toBe(403);
    expect(cookieWithoutOriginRes.body.code).toBe('MISSING_OR_NULL_ORIGIN');
  });

  it('enforces both account-level throttling and IP-level rate limiting', async () => {
    const { app: acctApp } = createTestSetup({ rateLimit: 50 });
    for (let i = 0; i < 5; i += 1) {
      const failRes = await request(acctApp)
        .post('/api/v1/auth/platform-admin/sign-in')
        .set('Origin', TRUSTED_ADMIN_ORIGIN)
        .send({
          password: 'WrongPassword!',
        });
      expect(failRes.status).toBe(401);
    }

    const throttledRes = await request(acctApp)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });
    expect(throttledRes.status).toBe(429);
    expect(throttledRes.body.code).toBe('RATE_LIMIT_EXCEEDED');

    resetPlatformAdminAccountThrottleForTests();
    const { app: ipApp } = createTestSetup({ rateLimit: 2 });
    const r1 = await request(ipApp)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({ password: 'bad' });
    const r2 = await request(ipApp)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({ password: 'bad' });
    const r3 = await request(ipApp)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({ password: 'bad' });

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('rejects expired sessions and immediately enforces session revocation', async () => {
    const { app } = createTestSetup();

    const loginRes = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });
    expect(loginRes.status).toBe(200);

    const cookiePair = extractCookiePair(loginRes.headers['set-cookie']);

    const stored = Array.from(sessionsByToken.values())[0];
    expect(stored).toBeDefined();
    if (!stored) {
      throw new Error('Expected stored session');
    }
    stored.expiresAt = new Date(Date.now() - 60_000);

    const expiredRes = await request(app)
      .get('/api/v1/admin/overview')
      .set('Cookie', cookiePair);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error.code).toBe('UNAUTHORIZED');

    const login2 = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });
    expect(login2.status).toBe(200);
    const cookie2 = extractCookiePair(login2.headers['set-cookie']);

    const signOutRes = await request(app)
      .post('/api/v1/auth/sign-out')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .set('Cookie', cookie2)
      .send({});
    expect(signOutRes.status).toBe(200);

    const afterRevokeRes = await request(app)
      .get('/api/v1/admin/overview')
      .set('Cookie', cookie2);
    expect(afterRevokeRes.status).toBe(401);
    expect(afterRevokeRes.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects temporary password auth in production even when enabled flag is true', async () => {
    const { app } = createTestSetup({
      environment: 'production',
      enabled: true,
    });

    const res = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLATFORM_ADMIN_PASSWORD_AUTH_FORBIDDEN_IN_PRODUCTION');
    expect(sessionsByToken.size).toBe(0);
  });

  it('rejects password auth when PLATFORM_ADMIN_PASSWORD_AUTH_ENABLED is false', async () => {
    const { app } = createTestSetup({
      environment: 'development',
      enabled: false,
    });

    const res = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PLATFORM_ADMIN_PASSWORD_AUTH_DISABLED');
    expect(sessionsByToken.size).toBe(0);
  });

  it('immediately blocks suspended admin session with 403 ACCOUNT_INACTIVE', async () => {
    const { app } = createTestSetup();

    const loginRes = await request(app)
      .post('/api/v1/auth/platform-admin/sign-in')
      .set('Origin', TRUSTED_ADMIN_ORIGIN)
      .send({
        password: VALID_TEST_PASSPHRASE,
      });
    expect(loginRes.status).toBe(200);

    const cookiePair = extractCookiePair(loginRes.headers['set-cookie']);

    const adminUser = usersById.get(ADMIN_USER_ID);
    if (!adminUser) {
      throw new Error('Expected admin user');
    }
    adminUser.isActive = false;
    adminUser.accountStatus = ACCOUNT_STATUSES.SUSPENDED;

    const suspendedRes = await request(app)
      .get('/api/v1/admin/overview')
      .set('Cookie', cookiePair);
    expect(suspendedRes.status).toBe(403);
    expect(suspendedRes.body.error.code).toBe('ACCOUNT_INACTIVE');
  });
});
