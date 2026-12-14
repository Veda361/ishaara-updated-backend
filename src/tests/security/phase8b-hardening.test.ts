import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import type { SessionVerificationResult } from '../../auth/session.service.js';
import { authConfig } from '../../config/auth.js';
import { PlatformRole } from '../../generated/prisma/enums.js';
import {
  createAuthSensitiveRateLimiter,
  createBookingCreateRateLimiter,
  createOtpVerifyRateLimiter,
  createPaymentActionRateLimiter,
  createSosTriggerRateLimiter,
} from '../../middleware/rate-limit.js';
import { DocumentsService } from '../../modules/verification/documents.service.js';
import {
  inspectFileSignature,
  validateFileMagicBytes,
} from '../../providers/storage/file-validation.js';
import type { StorageProvider } from '../../providers/storage/storage.provider.js';
import { ACCOUNT_STATUSES, GLOBAL_ROLES } from '../../shared/constants/roles.js';

const USER_PASSENGER = '11111111-1111-4111-8111-111111111111';
const USER_ADMIN = '22222222-2222-4222-8222-222222222222';
const STORAGE_OBJ_ID = '33333333-3333-4333-8333-333333333333';

function buildSession(
  overrides: Partial<SessionVerificationResult['user']> = {},
): SessionVerificationResult {
  const id = overrides.id ?? USER_PASSENGER;
  return {
    user: {
      id,
      email: 'user@ishaara.test',
      emailVerified: true,
      name: 'ISHAARA User',
      phoneNumber: '+919876543210',
      phoneNumberVerified: true,
      globalRole: GLOBAL_ROLES.PASSENGER,
      accountStatus: ACCOUNT_STATUSES.ACTIVE,
      isActive: true,
      isPlatformReviewer: false,
      platformRoles: [],
      ...overrides,
    },
    session: {
      id: '44444444-4444-4444-8444-444444444444',
      userId: id,
      expiresAt: new Date(Date.now() + 3600_000),
      token: 'session-token',
    },
  };
}

describe('Phase 8B Security Hardening Regression Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('8B.2 Authentication cookie & immediate revocation / suspension enforcement', () => {
    it('disables 5-minute session cookie cache by default so revocations take immediate effect', () => {
      expect(authConfig.cookieCacheEnabled).toBe(false);
    });

    it('immediately blocks deactivated/suspended and revoked sessions on sensitive routes', async () => {
      let currentSession: SessionVerificationResult | null = buildSession();

      const app = createApp({
        mountBetterAuth: false,
        environment: 'production',
        checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
        checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
        sessionResolver: () => Promise.resolve(currentSession),
      });

      // Account suspended after login -> immediately rejected with 403 ACCOUNT_INACTIVE
      currentSession = buildSession({
        accountStatus: ACCOUNT_STATUSES.SUSPENDED,
        isActive: false,
      });
      const suspendedRes = await request(app).get('/api/v1/users/me');
      expect(suspendedRes.status).toBe(403);
      expect(suspendedRes.body.error.code).toBe('ACCOUNT_INACTIVE');

      // Session revoked -> immediately rejected with 401 UNAUTHORIZED
      currentSession = null;
      const revokedRes = await request(app).post('/api/v1/sos').send({
        incidentType: 'SAFETY_CONCERN',
        description: 'Urgent help',
      });
      expect(revokedRes.status).toBe(401);
    });
  });

  describe('8B.3 Document upload Content-Type and magic-byte signature validation', () => {
    it('detects authentic PDF, JPEG, PNG, WebP headers and rejects disguised scripts or binaries', () => {
      expect(inspectFileSignature(Buffer.from('%PDF-1.7\n...'))).toBe('application/pdf');
      expect(inspectFileSignature(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBe('image/jpeg');
      expect(
        inspectFileSignature(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      ).toBe('image/png');
      expect(
        inspectFileSignature(
          Buffer.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
        ),
      ).toBe('image/webp');

      expect(inspectFileSignature(Buffer.from('<script>alert(1)</script>'))).toBeNull();
      expect(inspectFileSignature(Buffer.from('MZ\x90\x00\x03'))).toBeNull();
      expect(validateFileMagicBytes('application/pdf', Buffer.from([0xff, 0xd8, 0xff]))).toBe(
        false,
      );
      expect(validateFileMagicBytes('image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(
        true,
      );
    });

    it('rejects MIME-mismatched and magic-byte-spoofed uploads before marking UPLOADED', async () => {
      const markUploadedSpy = vi.fn().mockResolvedValue({
        id: STORAGE_OBJ_ID,
        ownerUserId: USER_PASSENGER,
        objectKey: 'private/drivers/u1/licence/doc.pdf',
        bucket: 'kyc-bucket',
        mimeType: 'application/pdf',
        fileExtension: '.pdf',
        sizeBytes: 1024,
        checksumSha256: null,
        uploadStatus: 'UPLOADED',
        createdAt: new Date(),
        uploadedAt: new Date(),
      });

      const baseStorageObject = {
        id: STORAGE_OBJ_ID,
        ownerUserId: USER_PASSENGER,
        objectKey: 'private/drivers/u1/licence/doc.pdf',
        bucket: 'kyc-bucket',
        mimeType: 'application/pdf',
        fileExtension: '.pdf',
        sizeBytes: 1024,
        checksumSha256: null,
        uploadStatus: 'PENDING_UPLOAD' as const,
        createdAt: new Date(),
        uploadedAt: null,
      };

      let mockContentType = 'text/html';
      let mockHeader = Buffer.from('<script>evil()</script>');

      const mockStorageProvider: StorageProvider = {
        name: 's3',
        uploadObject: () => Promise.reject(new Error('not used')),
        downloadObject: () => Promise.reject(new Error('not used')),
        deleteObject: () => Promise.resolve(),
        objectExists: () => Promise.resolve(true),
        getObjectMetadata: () =>
          Promise.resolve({
            key: baseStorageObject.objectKey,
            contentType: mockContentType,
            contentLength: 1024,
          }),
        readObjectHeader: () => Promise.resolve(mockHeader),
        createPresignedUploadUrl: () => Promise.reject(new Error('not used')),
        createPresignedDownloadUrl: () => Promise.reject(new Error('not used')),
      };

      const service = new DocumentsService(
        {
          canUploadForScope: () =>
            Promise.resolve({ authorized: true, resolvedOwnerId: USER_PASSENGER }),
          createPendingStorageObject: () => Promise.reject(new Error('not used')),
          findStorageObjectById: () =>
            Promise.resolve({
              storageObject: baseStorageObject,
              documentRecord: null,
            }),
          markUploaded: markUploadedSpy,
          isAgencyManagerOrOwner: () => Promise.resolve(false),
        },
        () => mockStorageProvider,
      );

      // 1. Wrong uploaded Content-Type
      await expect(
        service.confirmUpload({ storageObjectId: STORAGE_OBJ_ID, userId: USER_PASSENGER }),
      ).rejects.toMatchObject({ code: 'MIME_TYPE_MISMATCH', statusCode: 400 });
      expect(markUploadedSpy).not.toHaveBeenCalled();

      // 2. Spoofed Content-Type matching application/pdf, but magic bytes are HTML/executable
      mockContentType = 'application/pdf';
      mockHeader = Buffer.from('MZ\x90\x00invalid-pdf-payload');
      await expect(
        service.confirmUpload({ storageObjectId: STORAGE_OBJ_ID, userId: USER_PASSENGER }),
      ).rejects.toMatchObject({ code: 'FILE_SIGNATURE_MISMATCH', statusCode: 400 });
      expect(markUploadedSpy).not.toHaveBeenCalled();

      // 3. Valid Content-Type + authentic %PDF- magic bytes succeeds
      mockHeader = Buffer.from('%PDF-1.7\n1 0 obj\n');
      const confirmed = await service.confirmUpload({
        storageObjectId: STORAGE_OBJ_ID,
        userId: USER_PASSENGER,
      });
      expect(confirmed.uploadStatus).toBe('UPLOADED');
      expect(markUploadedSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('8B.4 Sensitive endpoint rate limiters', () => {
    it('returns 429 RATE_LIMIT_EXCEEDED when OTP verify, auth, booking, payment, and SOS limits are exceeded', async () => {
      const app = express();
      app.post('/otp-verify', createOtpVerifyRateLimiter(2), (_req, res) => {
        res.status(200).json({ ok: true });
      });
      app.post('/auth-signin', createAuthSensitiveRateLimiter(2), (_req, res) => {
        res.status(200).json({ ok: true });
      });
      app.post('/bookings', createBookingCreateRateLimiter(2), (_req, res) => {
        res.status(201).json({ ok: true });
      });
      app.post('/payments', createPaymentActionRateLimiter(2), (_req, res) => {
        res.status(201).json({ ok: true });
      });
      app.post('/sos', createSosTriggerRateLimiter(2), (_req, res) => {
        res.status(201).json({ ok: true });
      });

      for (const route of ['/otp-verify', '/auth-signin', '/bookings', '/payments', '/sos']) {
        expect((await request(app).post(route)).status).toBeLessThan(400);
        expect((await request(app).post(route)).status).toBeLessThan(400);
        const limited = await request(app).post(route);
        expect(limited.status).toBe(429);
        expect(limited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
      }
    });
  });

  describe('8B.5 Production API docs & /system/info exposure restrictions', () => {
    it('disables /openapi.json and /docs and protects /system/info in production while preserving dev access', async () => {
      let currentSession: SessionVerificationResult | null = null;
      const prodApp = createApp({
        mountBetterAuth: false,
        environment: 'production',
        checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
        checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
        sessionResolver: () => Promise.resolve(currentSession),
      });

      expect((await request(prodApp).get('/api/v1/openapi.json')).status).toBe(404);
      expect((await request(prodApp).get('/api/v1/docs/')).status).toBe(404);
      expect((await request(prodApp).get('/api/v1/system/info')).status).toBe(401);

      currentSession = buildSession();
      expect((await request(prodApp).get('/api/v1/system/info')).status).toBe(403);

      currentSession = buildSession({
        id: USER_ADMIN,
        isPlatformReviewer: true,
        platformRoles: [PlatformRole.PLATFORM_ADMIN],
      });
      const authorizedInfo = await request(prodApp).get('/api/v1/system/info');
      expect(authorizedInfo.status).toBe(200);
      expect(authorizedInfo.body.data.environment).toBe('production');

      const devApp = createApp({
        mountBetterAuth: false,
        environment: 'development',
        checkDatabaseHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
        checkRedisHealth: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
      });
      expect((await request(devApp).get('/api/v1/openapi.json')).status).toBe(200);
      expect((await request(devApp).get('/api/v1/system/info')).status).toBe(200);
    });
  });
});
