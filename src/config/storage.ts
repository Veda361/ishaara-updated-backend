import { S3CompatibleStorageProvider } from '../providers/storage/s3-storage.provider.js';
import {
  DisabledStorageProvider,
  type StorageProvider,
} from '../providers/storage/storage.provider.js';
import { env } from './env.js';

export interface StorageConfig {
  provider: typeof env.STORAGE_PROVIDER;
  bucket: string | undefined;
  region: string;
  endpoint: string | undefined;
  signedUrlExpiresInSeconds: number;
  maxFileSizeBytes: number;
}

export const storageConfig: StorageConfig = {
  provider: env.STORAGE_PROVIDER,
  bucket: env.STORAGE_BUCKET,
  region: env.STORAGE_REGION,
  endpoint: env.STORAGE_ENDPOINT,
  signedUrlExpiresInSeconds: env.STORAGE_SIGNED_URL_EXPIRES_IN,
  maxFileSizeBytes: env.STORAGE_MAX_FILE_SIZE_BYTES,
};

export function createStorageProvider(): StorageProvider {
  if (env.STORAGE_PROVIDER === 'disabled') {
    return new DisabledStorageProvider();
  }

  if (!env.STORAGE_BUCKET || !env.STORAGE_ACCESS_KEY || !env.STORAGE_SECRET_KEY) {
    throw new Error('Storage provider is enabled without required bucket/access credentials');
  }

  return new S3CompatibleStorageProvider({
    providerName: env.STORAGE_PROVIDER,
    bucket: env.STORAGE_BUCKET,
    region: env.STORAGE_REGION,
    ...(env.STORAGE_ENDPOINT ? { endpoint: env.STORAGE_ENDPOINT } : {}),
    accessKeyId: env.STORAGE_ACCESS_KEY,
    secretAccessKey: env.STORAGE_SECRET_KEY,
  });
}
