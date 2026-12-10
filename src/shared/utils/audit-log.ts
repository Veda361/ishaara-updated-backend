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
