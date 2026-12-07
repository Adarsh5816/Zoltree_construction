import { Prisma, SourceChannel } from '@prisma/client';
import { prisma } from './prisma.js';
import { RequestContext } from '../middleware/auth.js';

export interface AuditInput {
  organizationId?: string | null;
  actorUserId?: string | null;
  actorRole?: string | null;
  channel?: SourceChannel;
  action: string;
  entityType: string;
  entityId: string;
  ipAddress?: string | null;
  metadata?: unknown;
}

export async function recordAuditLog(
  input: AuditInput,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const client = tx ?? prisma;
  await client.auditLog.create({
    data: {
      organizationId: input.organizationId ?? null,
      actorUserId: input.actorUserId ?? null,
      actorRole: input.actorRole ?? null,
      channel: input.channel ?? 'WEB',
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      ipAddress: input.ipAddress ?? null,
      metadataJson: input.metadata
        ? (JSON.parse(JSON.stringify(input.metadata, (_, v) => (typeof v === 'bigint' ? v.toString() : v))) as Prisma.InputJsonValue)
        : undefined,
    },
  });
}

export function auditFromContext(
  ctx: RequestContext,
  action: string,
  entityType: string,
  entityId: string,
  metadata?: unknown
): AuditInput {
  return {
    organizationId: ctx.organizationId,
    actorUserId: ctx.userId,
    actorRole: ctx.orgRole ?? (ctx.isPlatformAdmin ? 'PLATFORM_ADMIN' : null),
    channel: ctx.channel,
    action,
    entityType,
    entityId,
    ipAddress: ctx.ipAddress,
    metadata,
  };
}
