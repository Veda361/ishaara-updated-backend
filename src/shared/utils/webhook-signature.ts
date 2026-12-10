import { createHmac, timingSafeEqual } from 'node:crypto';

export interface VerifyHmacSignatureInput {
  payload: string | Buffer;
  signature: string;
  secret: string;
  algorithm?: 'sha256' | 'sha512';
  prefix?: string;
}

/**
 * Constant-time HMAC verification for external provider webhooks (payments, verification, SMS).
 */
export function verifyHmacSignature({
  payload,
  signature,
  secret,
  algorithm = 'sha256',
  prefix = '',
}: VerifyHmacSignatureInput): boolean {
  if (!signature || !secret) {
    return false;
  }

  const normalizedSignature =
    prefix && signature.startsWith(prefix) ? signature.slice(prefix.length) : signature;

  const expectedDigest = createHmac(algorithm, secret).update(payload).digest('hex');

  const expectedBuffer = Buffer.from(expectedDigest, 'utf8');
  const providedBuffer = Buffer.from(normalizedSignature, 'utf8');

  if (expectedBuffer.length !== providedBuffer.length) {
    return false;
  }

  return timingSafeEqual(expectedBuffer, providedBuffer);
}

