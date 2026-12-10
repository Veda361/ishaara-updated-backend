import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyHmacSignature } from '../../shared/utils/webhook-signature.js';

describe('Webhook HMAC signature verification', () => {
  const secret = 'super-secret-webhook-signing-key';
  const payload = JSON.stringify({ event: 'payment.captured', orderId: 'ord_123' });

  it('returns true for a valid HMAC-SHA256 signature', () => {
    const signature = createHmac('sha256', secret).update(payload).digest('hex');

    expect(verifyHmacSignature({ payload, signature, secret })).toBe(true);
  });

  it('supports prefixed signatures and rejects tampered payloads', () => {
    const digest = createHmac('sha256', secret).update(payload).digest('hex');

    expect(
      verifyHmacSignature({
        payload,
        signature: `sha256=${digest}`,
        secret,
        prefix: 'sha256=',
      }),
    ).toBe(true);

    expect(
      verifyHmacSignature({
        payload: '{"event":"payment.captured","orderId":"ord_tampered"}',
        signature: `sha256=${digest}`,
        secret,
        prefix: 'sha256=',
      }),
    ).toBe(false);
  });

  it('returns false when signature or secret is empty', () => {
    expect(verifyHmacSignature({ payload, signature: '', secret })).toBe(false);
    expect(verifyHmacSignature({ payload, signature: 'abc', secret: '' })).toBe(false);
  });
});

