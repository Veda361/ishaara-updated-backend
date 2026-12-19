import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { auth } from '../../auth/better-auth.js';
import { authConfig } from '../../config/auth.js';
import type { SessionResolver } from '../../auth/session.service.js';
import { StorageUploadStatus } from '../../generated/prisma/enums.js';
import { createRequireAuth } from '../../middleware/authentication.js';
import { errorHandler } from '../../middleware/error-handler.js';
import {
  DocumentsService,
  type DocumentsRepository,
} from '../../modules/verification/documents.service.js';
import { createDocumentsRouter } from '../../modules/verification/verification.routes.js';
import type {
  OwnedStorageDocumentView,
  StorageObjectView,
} from '../../modules/verification/verification.types.js';
import type { StorageProvider } from '../../providers/storage/storage.provider.js';
import { ACCOUNT_STATUSES, GLOBAL_ROLES } from '../../shared/constants/roles.js';

const OWNER_USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const DOC_OWNED_ID = '33333333-3333-4333-8333-333333333333';
const DOC_OTHER_ID = '44444444-4444-4444-8444-444444444444';

function makeSessionResolver(): SessionResolver {
  return (headers) => {
    const authHeader = headers.authorization;
    if (authHeader === 'Bearer owner') {
      return Promise.resolve({
        user: {
          id: OWNER_USER_ID,
          email: 'driver@ishaara.test',
          emailVerified: true,
          name: 'Driver Owner',
          phoneNumber: '+919811112222',
          phoneNumberVerified: true,
          globalRole: GLOBAL_ROLES.INDIVIDUAL_DRIVER,
          accountStatus: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          platformRoles: [],
        },
        session: {
          id: 'sess-owner',
          userId: OWNER_USER_ID,
          expiresAt: new Date(Date.now() + 60_000),
          token: 'tok-owner',
        },
      });
    }
    if (authHeader === 'Bearer other') {
      return Promise.resolve({
        user: {
          id: OTHER_USER_ID,
          email: 'other@ishaara.test',
          emailVerified: true,
          name: 'Other User',
          phoneNumber: '+919833334444',
          phoneNumberVerified: true,
          globalRole: GLOBAL_ROLES.PASSENGER,
          accountStatus: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          isPlatformReviewer: false,
          platformRoles: [],
        },
        session: {
          id: 'sess-other',
          userId: OTHER_USER_ID,
          expiresAt: new Date(Date.now() + 60_000),
          token: 'tok-other',
        },
      });
    }
    return Promise.resolve(null);
  };
}

function makeStorageProviderStub(name: string): StorageProvider {
  return {
    name,
    uploadObject: vi.fn(),
    downloadObject: vi.fn(),
    deleteObject: vi.fn(),
    objectExists: vi.fn(),
    getObjectMetadata: vi.fn(),
    readObjectHeader: vi.fn(),
    createPresignedUploadUrl: vi.fn((opts) =>
      Promise.resolve({
        url: `https://storage.ishaara.test/upload/${encodeURIComponent(opts.key)}`,
        key: opts.key,
        expiresInSeconds: opts.expiresInSeconds,
      }),
    ),
    createPresignedDownloadUrl: vi.fn((opts) =>
      Promise.resolve({
        url: `https://storage.ishaara.test/signed/${encodeURIComponent(opts.key)}?exp=${opts.expiresInSeconds}`,
        key: opts.key,
        expiresInSeconds: opts.expiresInSeconds,
      }),
    ),
  };
}

describe('Auth Session Config & Document Storage Isolation', () => {
  it('configures Better Auth session persistence and cookie defaults safely', () => {
    expect(auth.options.session.expiresIn).toBe(authConfig.sessionExpiresInSeconds);
    expect(auth.options.session.cookieCache.enabled).toBe(authConfig.cookieCacheEnabled);
    expect(auth.options.advanced.defaultCookieAttributes.httpOnly).toBe(true);
    const google = auth.options.socialProviders?.google as { prompt?: string } | undefined;
    if (google) {
      expect(google.prompt).toBe('select_account');
    }
  });

  it('lists strictly authenticated user confirmed documents via GET /api/v1/documents/mine and generates fresh signed URLs for owner only', async () => {
    const ownedStorageRecord: StorageObjectView = {
      id: DOC_OWNED_ID,
      objectKey: 'drivers/dp-1/driver-photo/photo.png',
      bucket: 'ishara2-private-files',
      ownerUserId: OWNER_USER_ID,
      mimeType: 'image/png',
      fileExtension: 'png',
      sizeBytes: 20480,
      uploadStatus: StorageUploadStatus.UPLOADED,
      uploadedAt: new Date('2026-12-18T10:00:00.000Z'),
    };

    const otherStorageRecord: StorageObjectView = {
      ...ownedStorageRecord,
      id: DOC_OTHER_ID,
      objectKey: 'drivers/dp-2/driver-photo/other.png',
      ownerUserId: OTHER_USER_ID,
    };

    const listSpy = vi.fn(
      (params: { userId: string; scope?: string }): Promise<OwnedStorageDocumentView[]> => {
        if (params.userId !== OWNER_USER_ID) {
          return Promise.resolve([]);
        }
        const rows: OwnedStorageDocumentView[] = [
          {
            id: DOC_OWNED_ID,
            objectKey: `private/${ownedStorageRecord.objectKey}`,
            mimeType: 'image/png',
            fileExtension: 'png',
            sizeBytes: 20480,
            uploadStatus: StorageUploadStatus.UPLOADED,
            uploadedAt: ownedStorageRecord.uploadedAt,
            createdAt: new Date('2026-12-18T10:00:00.000Z'),
            documentRecord: null,
          },
        ];
        return Promise.resolve(
          params.scope
            ? rows.filter(
                (row) =>
                  row.objectKey.startsWith(`private/${params.scope}/`) ||
                  row.objectKey.startsWith(`${params.scope}/`),
              )
            : rows,
        );
      },
    );

    const repo: DocumentsRepository = {
      canUploadForScope: vi.fn(),
      createPendingStorageObject: vi.fn(),
      findStorageObjectById: vi.fn((id: string) => {
        if (id === DOC_OWNED_ID) {
          return Promise.resolve({ storageObject: ownedStorageRecord, documentRecord: null });
        }
        if (id === DOC_OTHER_ID) {
          return Promise.resolve({ storageObject: otherStorageRecord, documentRecord: null });
        }
        return Promise.resolve(null);
      }),
      markUploaded: vi.fn(),
      listOwnedUploadedObjects: listSpy,
      isAgencyManagerOrOwner: vi.fn(() => Promise.resolve(false)),
    };

    const storageProvider = makeStorageProviderStub('supabase');

    const app = express();
    app.use(express.json());
    const authMiddleware = createRequireAuth(makeSessionResolver());
    app.use(
      '/api/v1/documents',
      createDocumentsRouter({
        authMiddleware,
        documentsService: new DocumentsService(repo, () => storageProvider),
      }),
    );
    app.use(errorHandler);

    const ownerDocs = await request(app)
      .get('/api/v1/documents/mine?scope=drivers')
      .set('Authorization', 'Bearer owner');
    expect(ownerDocs.status).toBe(200);
    expect(ownerDocs.body.data).toHaveLength(1);
    expect(ownerDocs.body.data[0].id).toBe(DOC_OWNED_ID);

    const otherDocs = await request(app)
      .get('/api/v1/documents/mine?scope=drivers')
      .set('Authorization', 'Bearer other');
    expect(otherDocs.status).toBe(200);
    expect(otherDocs.body.data).toHaveLength(0);

    const ownerDownload = await request(app)
      .get(`/api/v1/documents/${DOC_OWNED_ID}/download-url`)
      .set('Authorization', 'Bearer owner');
    expect(ownerDownload.status).toBe(200);
    expect(ownerDownload.body.data.downloadUrl).toContain('https://storage.ishaara.test/signed/');

    const crossUserDownload = await request(app)
      .get(`/api/v1/documents/${DOC_OWNED_ID}/download-url`)
      .set('Authorization', 'Bearer other');
    expect(crossUserDownload.status).toBe(403);
  });

  it('returns 503 SERVICE_UNAVAILABLE instead of fake URL when storage provider is disabled', async () => {
    const record: StorageObjectView = {
      id: DOC_OWNED_ID,
      objectKey: 'drivers/dp-1/driving-license/dl.pdf',
      bucket: 'ishara2-private-files',
      ownerUserId: OWNER_USER_ID,
      mimeType: 'application/pdf',
      fileExtension: 'pdf',
      sizeBytes: 4096,
      uploadStatus: StorageUploadStatus.UPLOADED,
      uploadedAt: new Date(),
    };

    const repo: DocumentsRepository = {
      canUploadForScope: vi.fn(),
      createPendingStorageObject: vi.fn(),
      findStorageObjectById: vi.fn(() =>
        Promise.resolve({ storageObject: record, documentRecord: null }),
      ),
      markUploaded: vi.fn(),
      listOwnedUploadedObjects: vi.fn(() => Promise.resolve([])),
      isAgencyManagerOrOwner: vi.fn(() => Promise.resolve(false)),
    };

    const disabledStorage = makeStorageProviderStub('disabled');

    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1/documents',
      createDocumentsRouter({
        authMiddleware: createRequireAuth(makeSessionResolver()),
        documentsService: new DocumentsService(repo, () => disabledStorage),
      }),
    );
    app.use(errorHandler);

    const res = await request(app)
      .get(`/api/v1/documents/${DOC_OWNED_ID}/download-url`)
      .set('Authorization', 'Bearer owner');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('STORAGE_DISABLED');
  });
});
