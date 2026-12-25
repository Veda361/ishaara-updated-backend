import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type {
  DownloadedObject,
  ObjectMetadata,
  PresignedDownloadRequest,
  PresignedUploadRequest,
  StorageProvider,
  UploadObjectRequest,
} from './storage.provider.js';

export interface S3StorageProviderConfig {
  providerName: 's3' | 'minio' | 'supabase';
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function isNotFoundS3Error(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    err.name === 'NotFound' || err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404
  );
}

export class S3CompatibleStorageProvider implements StorageProvider {
  public readonly name: string;
  private readonly bucket: string;
  private readonly client: S3Client;

  constructor(config: S3StorageProviderConfig, clientOverride?: S3Client) {
    this.name = config.providerName;
    this.bucket = config.bucket;
    this.client =
      clientOverride ??
      new S3Client({
        region: config.region,
        ...(config.endpoint ? { endpoint: config.endpoint } : {}),
        // Supabase S3 and MinIO require path-style addressing
        forcePathStyle: config.providerName !== 's3' || Boolean(config.endpoint),
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });
  }

  async uploadObject(input: UploadObjectRequest): Promise<{ key: string; eTag?: string }> {
    const response = await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        Metadata: input.metadata,
      }),
    );

    return {
      key: input.key,
      ...(response.ETag ? { eTag: response.ETag } : {}),
    };
  }

  async downloadObject(key: string): Promise<DownloadedObject> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );

    if (!response.Body) {
      throw new Error(`Storage object "${key}" returned an empty body`);
    }

    const bytes = await response.Body.transformToByteArray();
    return {
      body: Buffer.from(bytes),
      contentType: response.ContentType ?? 'application/octet-stream',
      contentLength: response.ContentLength ?? bytes.byteLength,
    };
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
  }

  async objectExists(key: string): Promise<boolean> {
    const meta = await this.getObjectMetadata(key);
    return meta !== null;
  }

  async getObjectMetadata(key: string): Promise<ObjectMetadata | null> {
    try {
      const response = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
      return {
        key,
        contentType: response.ContentType ?? 'application/octet-stream',
        contentLength: response.ContentLength ?? 0,
        ...(response.ETag ? { eTag: response.ETag } : {}),
        ...(response.LastModified ? { lastModified: response.LastModified } : {}),
      };
    } catch (error) {
      if (isNotFoundS3Error(error)) {
        return null;
      }
      throw error;
    }
  }

  async readObjectHeader(key: string, maxBytes = 64): Promise<Buffer | null> {
    const clampedEnd = Math.max(15, Math.min(maxBytes - 1, 1023));
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Range: `bytes=0-${clampedEnd}`,
        }),
      );
      if (!response.Body) {
        return null;
      }
      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (error) {
      if (isNotFoundS3Error(error)) {
        return null;
      }
      throw error;
    }
  }

  async createPresignedUploadUrl(
    input: PresignedUploadRequest,
  ): Promise<{ url: string; key: string; expiresInSeconds: number }> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      ContentType: input.contentType,
    });

    const url = await getSignedUrl(this.client, command, {
      expiresIn: input.expiresInSeconds,
    });

    return {
      url,
      key: input.key,
      expiresInSeconds: input.expiresInSeconds,
    };
  }

  async createPresignedDownloadUrl(
    input: PresignedDownloadRequest,
  ): Promise<{ url: string; key: string; expiresInSeconds: number }> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      ...(input.downloadFilename
        ? {
            ResponseContentDisposition: `attachment; filename="${input.downloadFilename.replace(/"/g, '')}"`,
          }
        : {}),
    });

    const url = await getSignedUrl(this.client, command, {
      expiresIn: input.expiresInSeconds,
    });

    return {
      url,
      key: input.key,
      expiresInSeconds: input.expiresInSeconds,
    };
  }
}
