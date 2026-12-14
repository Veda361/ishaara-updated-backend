import { randomUUID } from 'node:crypto';
import { BadRequestError } from '../../shared/errors/app-error.js';

export type AllowedDocumentPurpose = 'PROFILE_PHOTO' | 'KYC_DOCUMENT' | 'VEHICLE_DOCUMENT';

const ALLOWED_MIME_EXTENSIONS: Record<string, readonly string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'application/pdf': ['.pdf'],
};

const PHOTO_ONLY_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface ValidateUploadFileInput {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  maxSizeBytes: number;
  purpose: AllowedDocumentPurpose;
}

export interface ValidatedUploadFile {
  mimeType: string;
  extension: string;
  sizeBytes: number;
}

export function validateUploadMetadata(input: ValidateUploadFileInput): ValidatedUploadFile {
  const rawName = input.fileName.trim();
  if (
    !rawName ||
    rawName.includes('..') ||
    rawName.includes('/') ||
    rawName.includes('\\') ||
    rawName.includes('\0')
  ) {
    throw new BadRequestError('Invalid file name', [], 'INVALID_FILE_NAME');
  }

  const lastDot = rawName.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === rawName.length - 1) {
    throw new BadRequestError('File must have a valid extension', [], 'INVALID_FILE_EXTENSION');
  }

  const extension = rawName.slice(lastDot).toLowerCase();
  const normalizedMime = input.mimeType.trim().toLowerCase();

  const allowedExtensions = ALLOWED_MIME_EXTENSIONS[normalizedMime];
  if (!allowedExtensions) {
    throw new BadRequestError(
      `Unsupported MIME type "${normalizedMime}"`,
      [],
      'UNSUPPORTED_MIME_TYPE',
    );
  }

  if (input.purpose === 'PROFILE_PHOTO' && !PHOTO_ONLY_MIMES.has(normalizedMime)) {
    throw new BadRequestError(
      'Profile photos must be JPEG, PNG, or WebP images',
      [],
      'UNSUPPORTED_MIME_TYPE',
    );
  }

  if (!allowedExtensions.includes(extension)) {
    throw new BadRequestError(
      `File extension "${extension}" does not match MIME type "${normalizedMime}"`,
      [],
      'MIME_EXTENSION_MISMATCH',
    );
  }

  if (!Number.isInteger(input.sizeBytes) || input.sizeBytes <= 0) {
    throw new BadRequestError('File size must be greater than 0 bytes', [], 'INVALID_FILE_SIZE');
  }

  if (input.sizeBytes > input.maxSizeBytes) {
    throw new BadRequestError(
      `File exceeds maximum allowed size of ${input.maxSizeBytes} bytes`,
      [],
      'FILE_TOO_LARGE',
    );
  }

  return {
    mimeType: normalizedMime,
    extension,
    sizeBytes: input.sizeBytes,
  };
}

export interface ControlledObjectKeyInput {
  scope: 'drivers' | 'agencies' | 'vehicles' | 'passengers';
  ownerId: string;
  category: string;
  extension: string;
}

export function buildControlledObjectKey({
  scope,
  ownerId,
  category,
  extension,
}: ControlledObjectKeyInput): string {
  const safeOwner = ownerId.replace(/[^a-zA-Z0-9-]/g, '');
  const safeCategory = category.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  const safeExt = extension.startsWith('.')
    ? extension.toLowerCase()
    : `.${extension.toLowerCase()}`;

  if (!safeOwner || !safeCategory) {
    throw new BadRequestError('Invalid object key scope parameters');
  }

  return `private/${scope}/${safeOwner}/${safeCategory}/${randomUUID()}${safeExt}`;
}

export type SupportedDocumentMimeType =
  'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';

export function normalizeMimeType(contentType: string): string {
  return contentType.split(';')[0]?.trim().toLowerCase() ?? '';
}

export function inspectFileSignature(bytes: Buffer): SupportedDocumentMimeType | null {
  if (bytes.length >= 5) {
    // %PDF-
    if (
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d
    ) {
      return 'application/pdf';
    }
  }

  if (bytes.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return 'image/png';
    }
  }

  if (bytes.length >= 3) {
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
  }

  if (bytes.length >= 12) {
    // WebP: RIFF....WEBP
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }

  return null;
}

export function validateFileMagicBytes(expectedMimeType: string, bytes: Buffer): boolean {
  const normalizedExpected = normalizeMimeType(expectedMimeType);
  const detected = inspectFileSignature(bytes);
  return detected !== null && detected === normalizedExpected;
}
