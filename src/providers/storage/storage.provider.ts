export interface UploadObjectRequest {
  key: string;
  body: Buffer;
  contentType: string;
  metadata?: Record<string, string>;
}

export interface DownloadedObject {
  body: Buffer;
  contentType: string;
  contentLength: number;
}

export interface ObjectMetadata {
  key: string;
  contentType: string;
  contentLength: number;
  eTag?: string;
  lastModified?: Date;
}

export interface PresignedUploadRequest {
  key: string;
  contentType: string;
  maxBytes: number;
  expiresInSeconds: number;
}

export interface PresignedDownloadRequest {
  key: string;
  expiresInSeconds: number;
  downloadFilename?: string;
}

export interface StorageProvider {
  readonly name: string;
  uploadObject(input: UploadObjectRequest): Promise<{ key: string; eTag?: string }>;
  downloadObject(key: string): Promise<DownloadedObject>;
  deleteObject(key: string): Promise<void>;
  objectExists(key: string): Promise<boolean>;
  getObjectMetadata(key: string): Promise<ObjectMetadata | null>;
  readObjectHeader?(key: string, maxBytes?: number): Promise<Buffer | null>;
  createPresignedUploadUrl(
    input: PresignedUploadRequest,
  ): Promise<{ url: string; key: string; expiresInSeconds: number }>;
  createPresignedDownloadUrl(
    input: PresignedDownloadRequest,
  ): Promise<{ url: string; key: string; expiresInSeconds: number }>;
}

export class DisabledStorageProvider implements StorageProvider {
  public readonly name = 'disabled';

  private disabledError(): Error {
    return new Error(
      'Object storage is disabled. Configure STORAGE_PROVIDER and bucket credentials.',
    );
  }

  uploadObject(): Promise<{ key: string; eTag?: string }> {
    return Promise.reject(this.disabledError());
  }

  downloadObject(): Promise<DownloadedObject> {
    return Promise.reject(this.disabledError());
  }

  deleteObject(): Promise<void> {
    return Promise.reject(this.disabledError());
  }

  objectExists(): Promise<boolean> {
    return Promise.reject(this.disabledError());
  }

  getObjectMetadata(): Promise<ObjectMetadata | null> {
    return Promise.reject(this.disabledError());
  }

  readObjectHeader(): Promise<Buffer | null> {
    return Promise.reject(this.disabledError());
  }

  createPresignedUploadUrl(): Promise<{ url: string; key: string; expiresInSeconds: number }> {
    return Promise.reject(this.disabledError());
  }

  createPresignedDownloadUrl(): Promise<{ url: string; key: string; expiresInSeconds: number }> {
    return Promise.reject(this.disabledError());
  }
}
