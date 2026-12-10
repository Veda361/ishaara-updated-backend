export interface PresignedUploadRequest {
  key: string;
  contentType: string;
  maxBytes: number;
  expiresInSeconds: number;
}

export interface StorageProvider {
  readonly name: string;
  createPresignedUploadUrl(input: PresignedUploadRequest): Promise<{ url: string; key: string }>;
}

export class DisabledStorageProvider implements StorageProvider {
  public readonly name = 'disabled';

  createPresignedUploadUrl(
    _input: PresignedUploadRequest,
  ): Promise<{ url: string; key: string }> {
    return Promise.reject(
      new Error('Object storage is disabled. Configure STORAGE_PROVIDER and bucket credentials.'),
    );
  }
}

