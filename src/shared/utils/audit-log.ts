import { prisma } from '../../config/database.js';
import type { Prisma } from '../../generated/prisma/client.js';

export interface AuditLogInput {
  actorId?: string | null;
  agencyId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  requestId?: string | null;
}

export interface AdminActionInput {
  actorUserId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  requestId?: string | null;
}

export async function recordAdminAction(
  input: AdminActionInput,
  tx: Prisma.TransactionClient = prisma,
): Promise<void> {
  await tx.adminActionLog.create({
    data: {
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      ...(input.beforeState ? { beforeState: input.beforeState as Prisma.InputJsonValue } : {}),
      ...(input.afterState ? { afterState: input.afterState as Prisma.InputJsonValue } : {}),
      ...(input.metadata ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
      ipAddress: input.ipAddress ?? null,
      requestId: input.requestId ?? null,
    },
  });

  await recordAuditLog(
    {
      actorId: input.actorUserId,
      action: input.action,
      entityType: input.targetType,
      entityId: input.targetId,
      metadata: {
        actorRole: input.actorRole,
        reason: input.reason,
        ...(input.metadata ?? {}),
      },
      ipAddress: input.ipAddress ?? null,
      requestId: input.requestId ?? null,
    },
    tx,
  );
}

export async function recordAuditLog(
  input: AuditLogInput,
  tx?: Prisma.TransactionClient,
): Promise<void> {
  const client = tx ?? prisma;
  await client.auditLog.create({
    data: {
      actorId: input.actorId ?? null,
      agencyId: input.agencyId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      ...(input.metadata ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
      ipAddress: input.ipAddress ?? null,
      requestId: input.requestId ?? null,
    },
  });
}
