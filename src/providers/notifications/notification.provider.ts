import { createSign } from 'node:crypto';
import * as http2 from 'node:http2';
import type { DevicePlatform } from '../../generated/prisma/enums.js';

export interface PushNotificationPayload {
  userId: string;
  deviceToken?: string;
  platform?: DevicePlatform;
  providerName?: string;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushDispatchResult {
  dispatched: boolean;
  provider: string;
  messageId?: string;
}

export interface NotificationProvider {
  readonly name: string;
  sendPush(payload: PushNotificationPayload): Promise<PushDispatchResult>;
}

export class DisabledNotificationProvider implements NotificationProvider {
  public readonly name = 'disabled';

  sendPush(_payload: PushNotificationPayload): Promise<PushDispatchResult> {
    return Promise.reject(
      new Error('Push notification provider is disabled. Configure PUSH_PROVIDER and credentials.'),
    );
  }
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export class FcmPushProvider implements NotificationProvider {
  public readonly name = 'fcm';
  private cachedAccessToken: { token: string; expiresAtMs: number } | null = null;

  constructor(
    private readonly config: FcmConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!config.projectId || !config.clientEmail || !config.privateKey) {
      throw new Error('FcmPushProvider requires projectId, clientEmail, and privateKey');
    }
  }

  private async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.cachedAccessToken && this.cachedAccessToken.expiresAtMs > now + 60_000) {
      return this.cachedAccessToken.token;
    }

    const iat = Math.floor(now / 1000);
    const exp = iat + 3600;
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64UrlEncode(
      JSON.stringify({
        iss: this.config.clientEmail,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat,
        exp,
      }),
    );

    const normalizedKey = this.config.privateKey.replace(/\\n/g, '\n');
    const signer = createSign('RSA-SHA256');
    signer.update(`${header}.${claims}`);
    const signature = base64UrlEncode(signer.sign(normalizedKey));
    const assertion = `${header}.${claims}.${signature}`;

    const tokenResp = await this.fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
      signal: AbortSignal.timeout(8_000),
    });

    const tokenData = (await tokenResp.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error_description?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(
        `FCM OAuth token exchange failed (${tokenResp.status}): ${tokenData.error_description ?? 'Unknown error'}`,
      );
    }

    this.cachedAccessToken = {
      token: tokenData.access_token,
      expiresAtMs: now + (tokenData.expires_in ?? 3600) * 1000,
    };

    return this.cachedAccessToken.token;
  }

  async sendPush(payload: PushNotificationPayload): Promise<PushDispatchResult> {
    if (!payload.deviceToken) {
      throw new Error('FCM delivery requires a registered deviceToken');
    }

    const accessToken = await this.getAccessToken();
    const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.config.projectId)}/messages:send`;

    const resp = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token: payload.deviceToken,
          notification: {
            title: payload.title,
            body: payload.body,
          },
          ...(payload.data ? { data: payload.data } : {}),
        },
      }),
      signal: AbortSignal.timeout(8_000),
    });

    const result = (await resp.json().catch(() => ({}))) as {
      name?: string;
      error?: { message?: string };
    };

    if (!resp.ok || !result.name) {
      throw new Error(
        `FCM push request failed (${resp.status}): ${result.error?.message ?? 'Unknown error'}`,
      );
    }

    return {
      dispatched: true,
      provider: this.name,
      messageId: result.name,
    };
  }
}

export interface ApnsConfig {
  keyId: string;
  teamId: string;
  bundleId: string;
  privateKey: string;
  useSandbox: boolean;
}

export type ApnsTransport = (params: {
  authority: string;
  path: string;
  headers: Record<string, string>;
  body: string;
}) => Promise<{ status: number; apnsId?: string; body: string }>;

const defaultApnsTransport: ApnsTransport = ({ authority, path, headers, body }) =>
  new Promise((resolve, reject) => {
    const client = http2.connect(authority);
    const timeout = setTimeout(() => {
      client.destroy();
      reject(new Error('APNs HTTP/2 request timed out'));
    }, 8_000);

    client.on('error', (err: unknown) => {
      clearTimeout(timeout);
      reject(err instanceof Error ? err : new Error(String(err)));
    });

    const req = client.request({
      ':method': 'POST',
      ':path': path,
      ...headers,
    });

    let status = 500;
    let apnsId: string | undefined;
    let responseBody = '';

    req.on('response', (respHeaders) => {
      const rawStatus = respHeaders[':status'];
      status =
        typeof rawStatus === 'number'
          ? rawStatus
          : typeof rawStatus === 'string'
            ? Number.parseInt(rawStatus, 10)
            : 500;
      const idHeader = respHeaders['apns-id'];
      if (typeof idHeader === 'string') {
        apnsId = idHeader;
      }
    });

    req.on('data', (chunk: Buffer) => {
      responseBody += chunk.toString('utf8');
    });

    req.on('end', () => {
      clearTimeout(timeout);
      client.close();
      resolve({ status, ...(apnsId ? { apnsId } : {}), body: responseBody });
    });

    req.on('error', (err: unknown) => {
      clearTimeout(timeout);
      client.destroy();
      reject(err instanceof Error ? err : new Error(String(err)));
    });

    req.end(body);
  });

export class ApnsPushProvider implements NotificationProvider {
  public readonly name = 'apns';

  constructor(
    private readonly config: ApnsConfig,
    private readonly transport: ApnsTransport = defaultApnsTransport,
  ) {
    if (!config.keyId || !config.teamId || !config.bundleId || !config.privateKey) {
      throw new Error('ApnsPushProvider requires keyId, teamId, bundleId, and privateKey');
    }
  }

  private signProviderJwt(): string {
    const header = base64UrlEncode(JSON.stringify({ alg: 'ES256', kid: this.config.keyId }));
    const claims = base64UrlEncode(
      JSON.stringify({
        iss: this.config.teamId,
        iat: Math.floor(Date.now() / 1000),
      }),
    );

    const normalizedKey = this.config.privateKey.replace(/\\n/g, '\n');
    const signer = createSign('SHA256');
    signer.update(`${header}.${claims}`);
    const sig = signer.sign({ key: normalizedKey, dsaEncoding: 'ieee-p1363' });
    return `${header}.${claims}.${base64UrlEncode(sig)}`;
  }

  async sendPush(payload: PushNotificationPayload): Promise<PushDispatchResult> {
    if (!payload.deviceToken) {
      throw new Error('APNs delivery requires a registered deviceToken');
    }

    const authority = this.config.useSandbox
      ? 'https://api.sandbox.push.apple.com:443'
      : 'https://api.push.apple.com:443';

    const jwt = this.signProviderJwt();
    const res = await this.transport({
      authority,
      path: `/3/device/${encodeURIComponent(payload.deviceToken)}`,
      headers: {
        authorization: `bearer ${jwt}`,
        'apns-topic': this.config.bundleId,
        'apns-push-type': 'alert',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        aps: {
          alert: {
            title: payload.title,
            body: payload.body,
          },
          sound: 'default',
        },
        ...(payload.data ? { data: payload.data } : {}),
      }),
    });

    if (res.status !== 200) {
      throw new Error(`APNs push failed (${res.status}): ${res.body}`);
    }

    return {
      dispatched: true,
      provider: this.name,
      ...(res.apnsId ? { messageId: res.apnsId } : {}),
    };
  }
}

export class CompositePushNotificationProvider implements NotificationProvider {
  public readonly name = 'hybrid';

  constructor(
    private readonly providers: {
      fcm?: NotificationProvider;
      apns?: NotificationProvider;
    },
  ) {}

  async sendPush(payload: PushNotificationPayload): Promise<PushDispatchResult> {
    if (payload.platform === 'IOS' && payload.providerName !== 'fcm') {
      if (!this.providers.apns) {
        throw new Error('APNs provider is not configured for iOS push tokens');
      }
      return this.providers.apns.sendPush(payload);
    }

    if (!this.providers.fcm) {
      throw new Error('FCM provider is not configured for Android/Web push tokens');
    }
    return this.providers.fcm.sendPush(payload);
  }
}
