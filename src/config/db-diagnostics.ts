import dns from 'node:dns/promises';
import net from 'node:net';
import pg from 'pg';

export type DatabaseErrorCategory =
  | 'MISSING_CONFIG'
  | 'MALFORMED_URL'
  | 'DNS_FAILURE'
  | 'TCP_TIMEOUT'
  | 'TLS_ERROR'
  | 'AUTH_FAILURE'
  | 'DATABASE_UNAVAILABLE'
  | 'POOL_TIMEOUT'
  | 'QUERY_TIMEOUT'
  | 'CONNECTION_TERMINATED'
  | 'UNKNOWN';

export interface SafeDatabaseTarget {
  scheme: string;
  hostname: string;
  port: number;
  database: string;
  sslMode: string | null;
  channelBinding: string | null;
  isPooler: boolean;
  isLoopback: boolean;
}

export interface DiagnosticCheckResult<T = Record<string, unknown>> {
  ok: boolean;
  latencyMs: number;
  category?: DatabaseErrorCategory;
  message?: string;
  details?: T;
}

export interface DatabaseDiagnosticReport {
  label: string;
  target: SafeDatabaseTarget | null;
  envPresent: boolean;
  urlValid: boolean;
  dns: DiagnosticCheckResult<{ addresses: Array<{ address: string; family: number }> }>;
  tcp: DiagnosticCheckResult<{ remoteAddress?: string; remoteFamily?: string }>;
  postgres: DiagnosticCheckResult<{
    now?: string;
    currentDatabase?: string;
    currentUser?: string;
    sslModeUsed?: string | null;
  }>;
  prisma?: DiagnosticCheckResult<{ ok: boolean }>;
}

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.localhost')
  );
}

export function parseSafeDatabaseTarget(rawUrl: string | undefined): SafeDatabaseTarget {
  if (!rawUrl || rawUrl.trim().length === 0) {
    throw Object.assign(new Error('Database connection string is missing'), {
      category: 'MISSING_CONFIG' satisfies DatabaseErrorCategory,
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw Object.assign(new Error('Database connection string is malformed'), {
      category: 'MALFORMED_URL' satisfies DatabaseErrorCategory,
    });
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw Object.assign(new Error('Database URI must use postgresql:// or postgres:// scheme'), {
      category: 'MALFORMED_URL' satisfies DatabaseErrorCategory,
    });
  }

  if (!parsed.hostname) {
    throw Object.assign(new Error('Database URI is missing hostname'), {
      category: 'MALFORMED_URL' satisfies DatabaseErrorCategory,
    });
  }

  const hostname = parsed.hostname;
  const port = parsed.port ? Number.parseInt(parsed.port, 10) : 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Object.assign(new Error('Database URI has invalid TCP port'), {
      category: 'MALFORMED_URL' satisfies DatabaseErrorCategory,
    });
  }

  const database = parsed.pathname.replace(/^\//, '') || 'postgres';
  const sslMode = parsed.searchParams.get('sslmode');
  const channelBinding = parsed.searchParams.get('channel_binding');
  const pgbouncer = parsed.searchParams.get('pgbouncer')?.toLowerCase() === 'true';

  return {
    scheme: parsed.protocol.replace(/:$/, ''),
    hostname,
    port,
    database,
    sslMode,
    channelBinding,
    isPooler: hostname.toLowerCase().includes('-pooler.') || pgbouncer,
    isLoopback: isLoopbackHostname(hostname),
  };
}

/**
 * Normalizes legacy libpq SSL modes ('prefer', 'require', 'verify-ca') on remote PostgreSQL
 * connections to explicit 'sslmode=verify-full' so strict certificate/hostname verification is
 * preserved without pg-connection-string deprecation security warnings.
 * Local loopback connections and explicit uselibpqcompat=true URIs are left untouched.
 */
export function normalizeNeonSslConnectionString(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return rawUrl;
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    return rawUrl;
  }

  if (isLoopbackHostname(parsed.hostname)) {
    return parsed.toString();
  }

  if (parsed.searchParams.get('uselibpqcompat')?.toLowerCase() === 'true') {
    return parsed.toString();
  }

  const currentMode = parsed.searchParams.get('sslmode')?.toLowerCase();
  if (
    currentMode === undefined ||
    currentMode === 'prefer' ||
    currentMode === 'require' ||
    currentMode === 'verify-ca'
  ) {
    parsed.searchParams.set('sslmode', 'verify-full');
  }

  return parsed.toString();
}

export function redactDatabaseErrorMessage(message: string): string {
  return message.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://<redacted>');
}

export function classifyDatabaseError(error: unknown): {
  category: DatabaseErrorCategory;
  safeMessage: string;
  retryable: boolean;
} {
  if (!error || typeof error !== 'object') {
    return {
      category: 'UNKNOWN',
      safeMessage: 'Unknown database error',
      retryable: false,
    };
  }

  const errObj = error as {
    code?: unknown;
    message?: unknown;
    category?: unknown;
    cause?: unknown;
  };

  if (typeof errObj.category === 'string') {
    const cat = errObj.category as DatabaseErrorCategory;
    return {
      category: cat,
      safeMessage: redactDatabaseErrorMessage(
        typeof errObj.message === 'string' ? errObj.message : 'Database configuration error',
      ),
      retryable: false,
    };
  }

  const code = typeof errObj.code === 'string' ? errObj.code : '';
  const rawMessage = typeof errObj.message === 'string' ? errObj.message : 'Unknown database error';
  const msg = redactDatabaseErrorMessage(rawMessage);
  const lower = msg.toLowerCase();

  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ENODATA') {
    return { category: 'DNS_FAILURE', safeMessage: msg, retryable: true };
  }

  if (
    code === '28P01' ||
    code === '28000' ||
    lower.includes('password authentication failed') ||
    lower.includes('authentication failed')
  ) {
    return { category: 'AUTH_FAILURE', safeMessage: msg, retryable: false };
  }

  if (
    code.startsWith('ERR_TLS') ||
    code === 'UNABLE_TO_VERIFY_LEAF_CERTIFICATE' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'CERT_HAS_EXPIRED' ||
    code === 'ERR_TLS_CERT_ALTNAME_INVALID' ||
    lower.includes('ssl') ||
    lower.includes('certificate') ||
    lower.includes('tls')
  ) {
    return { category: 'TLS_ERROR', safeMessage: msg, retryable: false };
  }

  if (
    lower.includes('connection terminated due to connection timeout') ||
    lower.includes('timeout exceeded when trying to connect') ||
    lower.includes('health probe timed out')
  ) {
    return { category: 'POOL_TIMEOUT', safeMessage: msg, retryable: true };
  }

  if (
    code === '57014' ||
    lower.includes('statement timeout') ||
    lower.includes('query read timeout') ||
    lower.includes('canceling statement due to statement timeout')
  ) {
    return { category: 'QUERY_TIMEOUT', safeMessage: msg, retryable: false };
  }

  if (code === 'ETIMEDOUT' || lower.includes('tcp probe timed out')) {
    return { category: 'TCP_TIMEOUT', safeMessage: msg, retryable: true };
  }

  if (
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    lower.includes('connection terminated unexpectedly') ||
    lower.includes('connection ended unexpectedly')
  ) {
    return { category: 'CONNECTION_TERMINATED', safeMessage: msg, retryable: true };
  }

  if (
    code === 'ECONNREFUSED' ||
    code === '3D000' ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code === 'P1001' ||
    lower.includes('database system is starting up') ||
    lower.includes('endpoint is disabled') ||
    lower.includes('does not exist')
  ) {
    const retryable = code === '57P03' || code === 'ECONNREFUSED' || code === 'P1001';
    return { category: 'DATABASE_UNAVAILABLE', safeMessage: msg, retryable };
  }

  if (errObj.cause && errObj.cause !== error) {
    return classifyDatabaseError(errObj.cause);
  }

  return { category: 'UNKNOWN', safeMessage: msg, retryable: false };
}

export async function diagnoseDatabaseConnection(params: {
  label: string;
  connectionString: string | undefined;
  timeoutMs?: number;
  prismaProbe?: () => Promise<unknown>;
}): Promise<DatabaseDiagnosticReport> {
  const timeoutMs = params.timeoutMs ?? 15_000;

  let target: SafeDatabaseTarget | null = null;
  try {
    target = parseSafeDatabaseTarget(params.connectionString);
  } catch (err) {
    const classified = classifyDatabaseError(err);
    return {
      label: params.label,
      target: null,
      envPresent: Boolean(params.connectionString && params.connectionString.trim().length > 0),
      urlValid: false,
      dns: {
        ok: false,
        latencyMs: 0,
        category: classified.category,
        message: classified.safeMessage,
      },
      tcp: {
        ok: false,
        latencyMs: 0,
        category: classified.category,
        message: classified.safeMessage,
      },
      postgres: {
        ok: false,
        latencyMs: 0,
        category: classified.category,
        message: classified.safeMessage,
      },
    };
  }

  const dnsStart = performance.now();
  let dnsResult: DatabaseDiagnosticReport['dns'];
  try {
    const addresses = await dns.lookup(target.hostname, { all: true });
    dnsResult = {
      ok: addresses.length > 0,
      latencyMs: Math.round(performance.now() - dnsStart),
      details: { addresses },
    };
  } catch (err) {
    const classified = classifyDatabaseError(err);
    dnsResult = {
      ok: false,
      latencyMs: Math.round(performance.now() - dnsStart),
      category: classified.category,
      message: classified.safeMessage,
    };
  }

  const tcpStart = performance.now();
  const tcpResult = await new Promise<DatabaseDiagnosticReport['tcp']>((resolve) => {
    const socket = net.createConnection({
      host: target.hostname,
      port: target.port,
      timeout: timeoutMs,
    });
    let settled = false;
    const finish = (res: DatabaseDiagnosticReport['tcp']) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(res);
    };

    socket.once('connect', () => {
      finish({
        ok: true,
        latencyMs: Math.round(performance.now() - tcpStart),
        details: {
          ...(socket.remoteAddress ? { remoteAddress: socket.remoteAddress } : {}),
          ...(socket.remoteFamily ? { remoteFamily: socket.remoteFamily } : {}),
        },
      });
    });

    socket.once('timeout', () => {
      finish({
        ok: false,
        latencyMs: Math.round(performance.now() - tcpStart),
        category: 'TCP_TIMEOUT',
        message: `TCP probe timed out after ${timeoutMs}ms`,
      });
    });

    socket.once('error', (err) => {
      const classified = classifyDatabaseError(err);
      finish({
        ok: false,
        latencyMs: Math.round(performance.now() - tcpStart),
        category: classified.category,
        message: classified.safeMessage,
      });
    });
  });

  const pgStart = performance.now();
  const normalizedUrl = normalizeNeonSslConnectionString(params.connectionString ?? '');
  const sslModeUsed = new URL(normalizedUrl).searchParams.get('sslmode');
  const diagPool = new pg.Pool({
    connectionString: normalizedUrl,
    max: 1,
    connectionTimeoutMillis: timeoutMs,
    query_timeout: timeoutMs,
  });

  let postgresResult: DatabaseDiagnosticReport['postgres'];
  try {
    const res = await diagPool.query<{
      now: Date | string;
      current_database: string;
      current_user: string;
    }>('SELECT NOW() AS now, current_database() AS current_database, current_user AS current_user');
    const row = res.rows[0];
    postgresResult = {
      ok: true,
      latencyMs: Math.round(performance.now() - pgStart),
      details: {
        now: row?.now instanceof Date ? row.now.toISOString() : (row?.now ?? ''),
        currentDatabase: row?.current_database ?? target.database,
        currentUser: row?.current_user ?? 'unknown',
        sslModeUsed,
      },
    };
  } catch (err) {
    const classified = classifyDatabaseError(err);
    postgresResult = {
      ok: false,
      latencyMs: Math.round(performance.now() - pgStart),
      category: classified.category,
      message: classified.safeMessage,
    };
  } finally {
    await diagPool.end().catch(() => {});
  }

  let prismaResult: DatabaseDiagnosticReport['prisma'];
  if (params.prismaProbe) {
    const prismaStart = performance.now();
    try {
      await params.prismaProbe();
      prismaResult = {
        ok: true,
        latencyMs: Math.round(performance.now() - prismaStart),
        details: { ok: true },
      };
    } catch (err) {
      const classified = classifyDatabaseError(err);
      prismaResult = {
        ok: false,
        latencyMs: Math.round(performance.now() - prismaStart),
        category: classified.category,
        message: classified.safeMessage,
      };
    }
  }

  return {
    label: params.label,
    target,
    envPresent: true,
    urlValid: true,
    dns: dnsResult,
    tcp: tcpResult,
    postgres: postgresResult,
    ...(prismaResult ? { prisma: prismaResult } : {}),
  };
}
