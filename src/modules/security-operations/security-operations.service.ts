import type { z } from 'zod';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import {
  BookingStatus,
  PaymentWebhookStatus,
  type SecurityAlertSeverity,
  SecurityAlertStatus,
} from '../../generated/prisma/enums.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { recordAdminAction } from '../../shared/utils/audit-log.js';
import type {
  adminActionSearchQuerySchema,
  auditLogSearchQuerySchema,
  createSecurityAlertBodySchema,
  listSecurityAlertsQuerySchema,
} from './security-operations.schema.js';

const SENSITIVE_KEY_PATTERN =
  /password|token|secret|otp|code|signature|authorization|cookie|privatekey|apikey|rawbody/i;

export function sanitizeSecurityMetadata(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeSecurityMetadata(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeSecurityMetadata(v, depth + 1);
      }
    }
    return out;
  }

  if (typeof value === 'string' && value.length > 1000) {
    return `${value.slice(0, 1000)}...[TRUNCATED]`;
  }

  return value;
}

export class SecurityOperationsService {
  async searchAuditLogs(query: z.infer<typeof auditLogSearchQuerySchema>) {
    const where: Prisma.AuditLogWhereInput = {
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.agencyId ? { agencyId: query.agencyId } : {}),
      ...(query.action ? { action: { contains: query.action, mode: 'insensitive' } } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.auditLog.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        ...row,
        metadata: sanitizeSecurityMetadata(row.metadata),
      })),
      total,
    };
  }

  async searchAdminActionLogs(query: z.infer<typeof adminActionSearchQuerySchema>) {
    const where: Prisma.AdminActionLogWhereInput = {
      ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
      ...(query.targetType ? { targetType: query.targetType } : {}),
      ...(query.action ? { action: { contains: query.action, mode: 'insensitive' } } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.adminActionLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.adminActionLog.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        ...row,
        beforeState: sanitizeSecurityMetadata(row.beforeState),
        afterState: sanitizeSecurityMetadata(row.afterState),
        metadata: sanitizeSecurityMetadata(row.metadata),
      })),
      total,
    };
  }

  async getSecuritySummary(hours: number) {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);

    const [
      authFailures,
      unauthorizedAttempts,
      suspensionsCount,
      rateLimitAlerts,
      invalidWebhookCount,
      failedWebhookCount,
      openSecurityAlerts,
      repeatedCancellationUsers,
    ] = await Promise.all([
      prisma.auditLog.count({
        where: {
          createdAt: { gte: since },
          action: { in: ['auth.login_failed', 'auth.otp_failed', 'USER_LOGIN_FAILED'] },
        },
      }),
      prisma.auditLog.count({
        where: {
          createdAt: { gte: since },
          action: { in: ['security.unauthorized_access', 'security.forbidden_access'] },
        },
      }),
      prisma.adminActionLog.count({
        where: {
          createdAt: { gte: since },
          action: { in: ['admin.user.suspended', 'admin.agency.suspended'] },
        },
      }),
      prisma.securityAlert.count({
        where: {
          createdAt: { gte: since },
          alertType: { in: ['RATE_LIMIT_BURST', 'OTP_ABUSE_DETECTED'] },
        },
      }),
      prisma.paymentWebhookEvent.count({
        where: { createdAt: { gte: since }, signatureValid: false },
      }),
      prisma.paymentWebhookEvent.count({
        where: { createdAt: { gte: since }, status: PaymentWebhookStatus.FAILED },
      }),
      prisma.securityAlert.groupBy({
        by: ['severity'],
        where: { status: { in: [SecurityAlertStatus.OPEN, SecurityAlertStatus.ACKNOWLEDGED] } },
        _count: { id: true },
      }),
      prisma.booking.groupBy({
        by: ['passengerUserId'],
        where: {
          createdAt: { gte: since },
          status: { in: [BookingStatus.CANCELLED, BookingStatus.EXPIRED] },
        },
        _count: { id: true },
        having: { id: { _count: { gte: 5 } } },
      }),
    ]);

    return {
      windowHours: hours,
      since: since.toISOString(),
      authenticationFailures: authFailures,
      unauthorizedAccessAttempts: unauthorizedAttempts,
      accountAndAgencySuspensions: suspensionsCount,
      rateLimitAndOtpAlerts: rateLimitAlerts,
      webhookMonitoring: {
        invalidSignatures: invalidWebhookCount,
        failedProcessing: failedWebhookCount,
      },
      repeatedBookingAbuseCandidates: repeatedCancellationUsers.map((row) => ({
        userId: row.passengerUserId,
        cancelledOrExpiredCount: row._count.id,
      })),
      openAlertsBySeverity: Object.fromEntries(
        openSecurityAlerts.map((item) => [item.severity, item._count.id]),
      ),
    };
  }

  async listSecurityAlerts(query: z.infer<typeof listSecurityAlertsQuerySchema>) {
    const where: Prisma.SecurityAlertWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.alertType ? { alertType: query.alertType } : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.securityAlert.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.securityAlert.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        ...row,
        details: sanitizeSecurityMetadata(row.details),
      })),
      total,
    };
  }

  async createSecurityAlert(params: {
    actorUserId: string;
    actorRole: string;
    input: z.infer<typeof createSecurityAlertBodySchema>;
    requestId?: string;
    ipAddress?: string;
  }) {
    const expiresAt = new Date(
      Date.now() + env.SECURITY_ALERT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );

    return prisma.$transaction(async (tx) => {
      const sanitizedDetails = params.input.details
        ? (sanitizeSecurityMetadata(params.input.details) as Prisma.InputJsonValue)
        : undefined;

      const alert = await tx.securityAlert.create({
        data: {
          alertType: params.input.alertType,
          severity: params.input.severity,
          userId: params.input.userId ?? null,
          agencyId: params.input.agencyId ?? null,
          ipAddress: params.input.ipAddress ?? null,
          summary: params.input.summary,
          ...(sanitizedDetails !== undefined ? { details: sanitizedDetails } : {}),
          expiresAt,
        },
      });

      await recordAdminAction(
        {
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          action: 'security.alert.created',
          targetType: 'SecurityAlert',
          targetId: alert.id,
          reason: params.input.summary,
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return alert;
    });
  }

  async transitionSecurityAlert(params: {
    alertId: string;
    nextStatus: SecurityAlertStatus;
    actorUserId: string;
    actorRole: string;
    notes: string;
    requestId?: string;
    ipAddress?: string;
  }) {
    const existing = await prisma.securityAlert.findUnique({ where: { id: params.alertId } });
    if (!existing) {
      throw new NotFoundError('Security alert not found', 'SECURITY_ALERT_NOT_FOUND');
    }

    if (
      existing.status === SecurityAlertStatus.RESOLVED ||
      existing.status === SecurityAlertStatus.DISMISSED
    ) {
      throw new ConflictError(
        `Security alert in status ${existing.status} cannot be transitioned`,
        'INVALID_ALERT_TRANSITION',
      );
    }

    const now = new Date();
    return prisma.$transaction(async (tx) => {
      const updated = await tx.securityAlert.update({
        where: { id: existing.id },
        data: {
          status: params.nextStatus,
          ...(params.nextStatus === SecurityAlertStatus.ACKNOWLEDGED
            ? { acknowledgedByUserId: params.actorUserId, acknowledgedAt: now }
            : {}),
          ...(params.nextStatus === SecurityAlertStatus.RESOLVED ||
          params.nextStatus === SecurityAlertStatus.DISMISSED
            ? { resolvedByUserId: params.actorUserId, resolvedAt: now }
            : {}),
          resolutionNotes: params.notes,
        },
      });

      await recordAdminAction(
        {
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          action: `security.alert.${params.nextStatus.toLowerCase()}`,
          targetType: 'SecurityAlert',
          targetId: existing.id,
          reason: params.notes,
          beforeState: { status: existing.status },
          afterState: { status: updated.status },
          requestId: params.requestId ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        tx,
      );

      return updated;
    });
  }

  async runRetentionSweep(params: {
    dryRun: boolean;
    actorUserId?: string;
    actorRole?: string;
    requestId?: string;
    ipAddress?: string;
  }) {
    const now = new Date();
    const auditCutoff = new Date(
      now.getTime() - env.AUDIT_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );

    const [expiredAlertsCount, expiredAuditLogsCount] = await Promise.all([
      prisma.securityAlert.count({
        where: {
          expiresAt: { lte: now },
          status: { in: [SecurityAlertStatus.RESOLVED, SecurityAlertStatus.DISMISSED] },
        },
      }),
      prisma.auditLog.count({
        where: { createdAt: { lt: auditCutoff } },
      }),
    ]);

    if (params.dryRun) {
      return {
        dryRun: true,
        eligibleSecurityAlerts: expiredAlertsCount,
        eligibleAuditLogs: expiredAuditLogsCount,
        auditCutoff: auditCutoff.toISOString(),
        deletedSecurityAlerts: 0,
        deletedAuditLogs: 0,
      };
    }

    const [deletedAlerts, deletedLogs] = await prisma.$transaction([
      prisma.securityAlert.deleteMany({
        where: {
          expiresAt: { lte: now },
          status: { in: [SecurityAlertStatus.RESOLVED, SecurityAlertStatus.DISMISSED] },
        },
      }),
      prisma.auditLog.deleteMany({
        where: { createdAt: { lt: auditCutoff } },
      }),
    ]);

    if (params.actorUserId && params.actorRole) {
      await recordAdminAction({
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        action: 'security.retention.executed',
        targetType: 'SecurityRetention',
        targetId: auditCutoff.toISOString(),
        reason: `Executed retention sweep: alerts=${deletedAlerts.count}, auditLogs=${deletedLogs.count}`,
        requestId: params.requestId ?? null,
        ipAddress: params.ipAddress ?? null,
      });
    }

    return {
      dryRun: false,
      eligibleSecurityAlerts: expiredAlertsCount,
      eligibleAuditLogs: expiredAuditLogsCount,
      auditCutoff: auditCutoff.toISOString(),
      deletedSecurityAlerts: deletedAlerts.count,
      deletedAuditLogs: deletedLogs.count,
    };
  }

  async recordAutomatedSignal(input: {
    alertType: string;
    severity: SecurityAlertSeverity;
    summary: string;
    userId?: string;
    agencyId?: string;
    ipAddress?: string;
    details?: Record<string, unknown>;
  }): Promise<void> {
    const expiresAt = new Date(
      Date.now() + env.SECURITY_ALERT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    const sanitized = input.details
      ? (sanitizeSecurityMetadata(input.details) as Prisma.InputJsonValue)
      : undefined;

    await prisma.securityAlert.create({
      data: {
        alertType: input.alertType,
        severity: input.severity,
        summary: input.summary,
        userId: input.userId ?? null,
        agencyId: input.agencyId ?? null,
        ipAddress: input.ipAddress ?? null,
        ...(sanitized !== undefined ? { details: sanitized } : {}),
        expiresAt,
      },
    });
  }
}

export const securityOperationsService = new SecurityOperationsService();
