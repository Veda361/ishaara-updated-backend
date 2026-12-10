import { env } from './env.js';
import {
  DisabledStorageProvider,
  type StorageProvider,
} from '../providers/storage/storage.provider.js';

export interface StorageConfig {
  provider: typeof env.STORAGE_PROVIDER;
  bucket: string | undefined;
  region: string;
  endpoint: string | undefined;
}

export const storageConfig: StorageConfig = {
  provider: env.STORAGE_PROVIDER,
  bucket: env.STORAGE_BUCKET,
  region: env.STORAGE_REGION,
  endpoint: env.STORAGE_ENDPOINT,
};

export function createStorageProvider(): StorageProvider {
  if (env.STORAGE_PROVIDER === 'disabled') {
    return new DisabledStorageProvider();
  }
  throw new Error(
    `Storage provider "${env.STORAGE_PROVIDER}" adapter is reserved for implementation`,
  );
}
