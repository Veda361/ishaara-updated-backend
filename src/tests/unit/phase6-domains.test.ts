import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  resolveEffectivePlatformPermissions,
  hasAnyPlatformPermission,
} from '../../auth/permissions/platform-permissions.js';
import { resolveFcmConfig } from '../../config/providers.js';
import { PlatformRole } from '../../generated/prisma/enums.js';
import { isValidIanaTimeZone } from '../../modules/analytics/analytics.schema.js';
import { criticalLimitsMetadataSchema } from '../../modules/feature-flags/feature-flags.schema.js';
import { notificationsService } from '../../modules/notifications/notifications.service.js';
import { metricsRegistry } from '../../modules/operational-monitoring/metrics.registry.js';
import { sanitizeSecurityMetadata } from '../../modules/security-operations/security-operations.service.js';
import { ResendEmailProvider } from '../../providers/email/email.provider.js';
import {
  ApnsPushProvider,
  FcmPushProvider,
} from '../../providers/notifications/notification.provider.js';
import { TwilioSmsProvider } from '../../providers/sms/sms.provider.js';

describe('Phase 6 Domain Unit Tests', () => {
  it('enforces least-privilege platform RBAC permissions and supports custom policy overrides', () => {
    const supportPerms = resolveEffectivePlatformPermissions(
      [{ role: PlatformRole.SUPPORT_AGENT }],
      false,
    );
    expect(supportPerms.has('platform:support:manage')).toBe(true);
    expect(supportPerms.has('platform:sos:manage')).toBe(true);
    expect(supportPerms.has('platform:finance:read')).toBe(false);
    expect(supportPerms.has('platform:users:manage')).toBe(false);
    expect(supportPerms.has('platform:verification:review')).toBe(false);

    const financePerms = resolveEffectivePlatformPermissions(
      [{ role: PlatformRole.FINANCE_OPERATOR }],
      false,
    );
    expect(financePerms.has('platform:reconciliation:resolve')).toBe(true);
    expect(financePerms.has('platform:flags:manage')).toBe(false);

    const legacyReviewerPerms = resolveEffectivePlatformPermissions([], true);
    expect(legacyReviewerPerms.has('platform:verification:review')).toBe(true);
    expect(legacyReviewerPerms.has('platform:roles:manage')).toBe(false);

    const customScoped = resolveEffectivePlatformPermissions(
      [{ role: PlatformRole.SUPPORT_AGENT, permissions: ['platform:analytics:read'] }],
      false,
    );
    expect(hasAnyPlatformPermission(customScoped, ['platform:analytics:read'])).toBe(true);
  });

  it('recursively redacts sensitive tokens, secrets, OTPs, and raw payloads in security logs', () => {
    const redacted = sanitizeSecurityMetadata({
      bookingId: 'b-1',
      nested: {
        otp: '123456',
        accessToken: 'jwt-secret-value',
        webhookSecret: 'whsec_test',
        deviceToken: 'fcm-token-xyz',
        safeField: 'visible',
      },
      authorization: 'Bearer xyz',
    }) as Record<string, unknown>;

    expect(redacted['authorization']).toBe('[REDACTED]');
    const nested = redacted['nested'] as Record<string, unknown>;
    expect(nested['otp']).toBe('[REDACTED]');
    expect(nested['accessToken']).toBe('[REDACTED]');
    expect(nested['webhookSecret']).toBe('[REDACTED]');
    expect(nested['deviceToken']).toBe('[REDACTED]');
    expect(nested['safeField']).toBe('visible');
  });

  it('validates IANA timezones and critical feature-flag metadata', () => {
    expect(isValidIanaTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidIanaTimeZone('UTC')).toBe(true);
    expect(isValidIanaTimeZone('Invalid/Zone_123')).toBe(false);

    expect(
      criticalLimitsMetadataSchema.safeParse({
        maxSeatsPerBooking: 6,
        apiRateLimitPerMinute: 120,
        maintenanceMessage: 'Upgrade in progress',
      }).success,
    ).toBe(true);

    expect(
      criticalLimitsMetadataSchema.safeParse({
        maxSeatsPerBooking: 500,
      }).success,
    ).toBe(false);
  });

  it('dispatches Resend emails only when Resend confirms a message ID', async () => {
    const provider = new ResendEmailProvider('re_test_key', 'noreply@ishaara.app');
    const mockClient = (
      provider as unknown as {
        client: { emails: { send: ReturnType<typeof vi.fn> } };
      }
    ).client;

    const sendSpy = vi
      .spyOn(mockClient.emails, 'send')
      .mockResolvedValueOnce({ data: { id: 'email_123' }, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'Invalid domain', name: 'validation_error', statusCode: 400 },
      });

    const ok = await provider.sendEmail({
      to: 'user@ishaara.app',
      subject: 'Hello',
      text: 'Body',
    });
    expect(ok).toEqual({ delivered: true, messageId: 'email_123' });

    await expect(
      provider.sendEmail({ to: 'user@ishaara.app', subject: 'Fail', text: 'Body' }),
    ).rejects.toThrow(/Invalid domain/);
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });

  it('dispatches Twilio SMS with HTTP Basic Auth and fails cleanly on error status', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ sid: 'SM_123' }), { status: 201 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Unverified number' }), { status: 400 }),
      );

    const twilio = new TwilioSmsProvider('AC_test', 'token_test', 'ISHAARA', fetchMock);
    const sent = await twilio.sendSms({ to: '+919876543210', body: 'Test alert' });
    expect(sent).toEqual({ delivered: true, provider: 'twilio', messageId: 'SM_123' });

    await expect(twilio.sendSms({ to: '+919876543210', body: 'Fail' })).rejects.toThrow(
      /Unverified number/,
    );
  });

  it('signs FCM RSA-SHA256 JWT & sends push, and signs APNs ES256 JWT over injectable transport', async () => {
    const rsa = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const fcmFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'oauth_tok', expires_in: 3600 }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ name: 'projects/p1/messages/m1' }), { status: 200 }),
      );

    const fcm = new FcmPushProvider(
      {
        projectId: 'p1',
        clientEmail: 'fcm@p1.iam.gserviceaccount.com',
        privateKey: rsa.privateKey,
      },
      fcmFetch,
    );
    const fcmRes = await fcm.sendPush({
      userId: 'u-1',
      deviceToken: 'android-tok-1234567890',
      title: 'Ride Confirmed',
      body: 'Driver is on the way',
    });
    expect(fcmRes).toEqual({
      dispatched: true,
      provider: 'fcm',
      messageId: 'projects/p1/messages/m1',
    });

    const ec = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const apns = new ApnsPushProvider(
      {
        keyId: 'KEY1234567',
        teamId: 'TEAM123456',
        bundleId: 'com.ishaara.app',
        privateKey: ec.privateKey,
        useSandbox: true,
      },
      (req) => {
        expect(req.authority).toContain('sandbox.push.apple.com');
        expect(req.headers['apns-topic']).toBe('com.ishaara.app');
        expect(req.headers['authorization']).toMatch(/^bearer /);
        return Promise.resolve({ status: 200, apnsId: 'apns-uuid-1', body: '' });
      },
    );

    const apnsRes = await apns.sendPush({
      userId: 'u-1',
      deviceToken: 'ios-tok-1234567890',
      title: 'Ride Confirmed',
      body: 'Driver arrived',
    });
    expect(apnsRes).toEqual({
      dispatched: true,
      provider: 'apns',
      messageId: 'apns-uuid-1',
    });
  });

  it('tracks HTTP latency percentiles and webhook metrics safely', () => {
    metricsRegistry.recordHttpRequest(200, 12.5);
    metricsRegistry.recordHttpRequest(500, 88.2);
    metricsRegistry.recordWebhookEvent('received');
    metricsRegistry.recordWebhookEvent('processed');
    metricsRegistry.setActiveSockets(4);

    const summary = metricsRegistry.getHttpSummary();
    expect(summary.requestCount).toBeGreaterThanOrEqual(2);
    expect(summary.error5xxCount).toBeGreaterThanOrEqual(1);
    expect(summary.p95LatencyMs).toBeGreaterThan(0);
    expect(summary.activeSockets).toBe(4);
    expect(summary.webhooks.processed).toBeGreaterThanOrEqual(1);
  });

  it('loads FCM service account JSON safely and exposes public web push config without private secrets', async () => {
    const rsa = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const tmpDir = mkdtempSync(join(tmpdir(), 'ishaara-fcm-'));
    try {
      const jsonPath = join(tmpDir, 'service-account.json');
      writeFileSync(
        jsonPath,
        JSON.stringify({
          type: 'service_account',
          project_id: 'demo-proj',
          client_email: 'fcm@demo-proj.iam.gserviceaccount.com',
          private_key: rsa.privateKey,
        }),
      );

      const loaded = resolveFcmConfig({ serviceAccountPath: jsonPath });
      expect(loaded).toEqual({
        projectId: 'demo-proj',
        clientEmail: 'fcm@demo-proj.iam.gserviceaccount.com',
        privateKey: rsa.privateKey,
      });

      const webCfg = notificationsService.getPublicWebPushConfig();
      expect(webCfg).toHaveProperty('firebaseConfig');
      expect(webCfg).toHaveProperty('vapidKey');
      expect(JSON.stringify(webCfg)).not.toContain('private_key');
      expect(JSON.stringify(webCfg)).not.toContain('privateKey');

      // Also verify local Firebase Admin SDK service account JSON if present on developer disk
      const localJson = join(
        process.cwd(),
        'ai-interview-platform-5e3c9-firebase-adminsdk-fbsvc-8048ce6891.json',
      );
      if (existsSync(localJson)) {
        const cfg = resolveFcmConfig({ serviceAccountPath: localJson });
        expect(cfg?.projectId).toBe('ai-interview-platform-5e3c9');
        expect(cfg?.clientEmail).toContain('ai-interview-platform-5e3c9.iam.gserviceaccount.com');
        if (!cfg) {
          throw new Error('Expected local FCM config');
        }

        let capturedAssertion = '';
        const verifyFetch: typeof fetch = (_url, init) => {
          const bodyStr = typeof init?.body === 'string' ? init.body : '';
          capturedAssertion = new URLSearchParams(bodyStr).get('assertion') ?? '';
          return Promise.resolve(
            new Response(JSON.stringify({ access_token: 'ok', expires_in: 3600 }), { status: 200 }),
          );
        };
        const fcm = new FcmPushProvider(cfg, verifyFetch);
        await (fcm as unknown as { getAccessToken: () => Promise<string> }).getAccessToken();

        const [hdr, payload, sigB64] = capturedAssertion.split('.');
        expect(hdr && payload && sigB64).toBeTruthy();
        if (!hdr || !payload || !sigB64) {
          throw new Error('Invalid JWT format signed by FcmPushProvider');
        }
        const rawSvc = JSON.parse(readFileSync(localJson, 'utf8')) as { private_key: string };
        const pubKey = createPublicKey(rawSvc.private_key);
        const verifier = createVerify('RSA-SHA256');
        verifier.update(`${hdr}.${payload}`);
        expect(verifier.verify(pubKey, Buffer.from(sigB64, 'base64url'))).toBe(true);
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
