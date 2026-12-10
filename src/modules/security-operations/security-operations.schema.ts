import { z } from 'zod';
import { SecurityAlertSeverity, SecurityAlertStatus } from '../../generated/prisma/enums.js';

export const auditLogSearchQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  actorId: z.uuid().optional(),
  agencyId: z.uuid().optional(),
  action: z.string().trim().min(1).max(100).optional(),
  entityType: z.string().trim().min(1).max(80).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
});

export const adminActionSearchQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  actorUserId: z.uuid().optional(),
  targetType: z.string().trim().min(1).max(80).optional(),
  action: z.string().trim().min(1).max(100).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
});

export const securitySummaryQuerySchema = z.object({
  hours: z.coerce.number().int().min(1).max(720).default(24),
});

export const listSecurityAlertsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(SecurityAlertStatus).optional(),
  severity: z.enum(SecurityAlertSeverity).optional(),
  alertType: z.string().trim().min(1).max(100).optional(),
});

export const createSecurityAlertBodySchema = z.object({
  alertType: z.string().trim().min(3).max(100),
  severity: z.enum(SecurityAlertSeverity),
  userId: z.uuid().optional(),
  agencyId: z.uuid().optional(),
  ipAddress: z.string().trim().max(64).optional(),
  summary: z.string().trim().min(5).max(500),
  details: z.record(z.string(), z.unknown()).optional(),
});

export const securityAlertIdParamSchema = z.object({
  alertId: z.uuid(),
});

export const alertActionBodySchema = z.object({
  notes: z.string().trim().min(3).max(500),
});

export const retentionSweepBodySchema = z.object({
  dryRun: z.boolean().default(false),
});
