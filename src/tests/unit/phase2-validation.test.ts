import { describe, expect, it } from 'vitest';
import { OtpService } from '../../auth/otp/otp.service.js';
import { parseEnv } from '../../config/env.js';
import { WorkflowVerificationStatus } from '../../generated/prisma/enums.js';
import { assertVerificationTransition } from '../../modules/verification/verification-state-machine.js';
import { registerVehicleSchema } from '../../modules/vehicles/vehicles.schema.js';
import {
  buildControlledObjectKey,
  validateUploadMetadata,
} from '../../providers/storage/file-validation.js';

describe('Phase 2 unit validations & state machines', () => {
  describe('File validation and controlled object keys', () => {
    it('accepts valid KYC PDF and JPEG files', () => {
      const pdf = validateUploadMetadata({
        fileName: 'driving-licence.PDF',
        mimeType: 'application/pdf',
        sizeBytes: 250_000,
        maxSizeBytes: 5_000_000,
        purpose: 'KYC_DOCUMENT',
      });
      expect(pdf.extension).toBe('.pdf');
      expect(pdf.mimeType).toBe('application/pdf');

      const key = buildControlledObjectKey({
        scope: 'drivers',
        ownerId: '22222222-2222-4222-8222-222222222222',
        category: 'driving_licence',
        extension: pdf.extension,
      });
      expect(key).toMatch(
        /^private\/drivers\/22222222-2222-4222-8222-222222222222\/driving_licence\/[0-9a-f-]+\.pdf$/,
      );
    });

    it('rejects path traversal, MIME spoofing, oversized files, and PDFs for profile photos', () => {
      expect(() =>
        validateUploadMetadata({
          fileName: '../../etc/passwd.png',
          mimeType: 'image/png',
          sizeBytes: 1024,
          maxSizeBytes: 5_000_000,
          purpose: 'KYC_DOCUMENT',
        }),
      ).toThrow(/Invalid file name/);

      expect(() =>
        validateUploadMetadata({
          fileName: 'payload.pdf',
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
          maxSizeBytes: 5_000_000,
          purpose: 'KYC_DOCUMENT',
        }),
      ).toThrow(/does not match MIME type/);

      expect(() =>
        validateUploadMetadata({
          fileName: 'avatar.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1024,
          maxSizeBytes: 5_000_000,
          purpose: 'PROFILE_PHOTO',
        }),
      ).toThrow(/Profile photos must be JPEG, PNG, or WebP/);

      expect(() =>
        validateUploadMetadata({
          fileName: 'large.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 12_000_000,
          maxSizeBytes: 10_000_000,
          purpose: 'KYC_DOCUMENT',
        }),
      ).toThrow(/exceeds maximum allowed size/);
    });
  });

  describe('Vehicle registration schema', () => {
    it('normalizes valid vehicle registration numbers and validates capacity/year', () => {
      const parsed = registerVehicleSchema.parse({
        registrationNumber: 'ka-01 ab 1234',
        category: 'SEDAN',
        manufacturer: 'Toyota',
        model: 'Etios',
        manufacturingYear: 2022,
        seatingCapacity: 4,
        fuelType: 'PETROL',
      });

      expect(parsed.registrationNumber).toBe('KA01AB1234');
    });

    it('rejects invalid registration numbers', () => {
      expect(() =>
        registerVehicleSchema.parse({
          registrationNumber: '12345',
          category: 'SEDAN',
          manufacturer: 'Toyota',
          model: 'Etios',
          manufacturingYear: 2022,
          seatingCapacity: 4,
          fuelType: 'PETROL',
        }),
      ).toThrow();
    });
  });

  describe('Verification state machine', () => {
    it('permits valid state transitions and rejects invalid shortcuts', () => {
      expect(() => {
        assertVerificationTransition(
          WorkflowVerificationStatus.NOT_SUBMITTED,
          WorkflowVerificationStatus.PENDING_REVIEW,
        );
      }).not.toThrow();

      expect(() => {
        assertVerificationTransition(
          WorkflowVerificationStatus.UNDER_REVIEW,
          WorkflowVerificationStatus.APPROVED,
        );
      }).not.toThrow();

      expect(() => {
        assertVerificationTransition(
          WorkflowVerificationStatus.NOT_SUBMITTED,
          WorkflowVerificationStatus.APPROVED,
        );
      }).toThrow(/Invalid verification status transition/);

      expect(() => {
        assertVerificationTransition(
          WorkflowVerificationStatus.REJECTED,
          WorkflowVerificationStatus.APPROVED,
        );
      }).toThrow(/Invalid verification status transition/);
    });
  });

  describe('OTP resend cooldown & env validation', () => {
    it('enforces resend cooldown via cooldown store', async () => {
      const seen = new Set<string>();
      const otpService = new OtpService({
        smsProvider: {
          name: 'test-stub',
          sendSms: () => Promise.resolve({ delivered: true, provider: 'test-stub' }),
        },
        cooldownStore: {
          acquireCooldown: (key) => {
            if (seen.has(key)) {
              return Promise.resolve(false);
            }
            seen.add(key);
            return Promise.resolve(true);
          },
        },
        cooldownSeconds: 60,
      });

      await expect(
        otpService.dispatchLoginOtp({ phoneNumber: '+919876543210', code: '123456' }),
      ).resolves.toBeUndefined();

      await expect(
        otpService.dispatchLoginOtp({ phoneNumber: '+919876543210', code: '654321' }),
      ).rejects.toThrow(/wait 60 seconds/);
    });

    it('validates Supabase S3 storage and paired Google OAuth env variables', () => {
      const baseEnv: NodeJS.ProcessEnv = {
        NODE_ENV: 'development',
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/ishaara',
        REDIS_URL: 'redis://localhost:6379',
        BETTER_AUTH_SECRET: 'test-secret-with-at-least-thirty-two-characters',
      };

      expect(() =>
        parseEnv({
          ...baseEnv,
          STORAGE_PROVIDER: 'supabase',
          STORAGE_BUCKET: 'ishaara-kyc',
          STORAGE_ACCESS_KEY: 'key',
          STORAGE_SECRET_KEY: 'secret',
        }),
      ).toThrow(/STORAGE_ENDPOINT/);

      const validSupabase = parseEnv({
        ...baseEnv,
        STORAGE_PROVIDER: 'supabase',
        STORAGE_BUCKET: 'ishaara-kyc',
        STORAGE_ENDPOINT: 'https://example.supabase.co/storage/v1/s3',
        STORAGE_ACCESS_KEY: 'key',
        STORAGE_SECRET_KEY: 'secret',
      });
      expect(validSupabase.STORAGE_PROVIDER).toBe('supabase');

      expect(() =>
        parseEnv({
          ...baseEnv,
          GOOGLE_CLIENT_ID: 'only-client-id',
        }),
      ).toThrow(/GOOGLE_CLIENT_SECRET/);
    });
  });
});
