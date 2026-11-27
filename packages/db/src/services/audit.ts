import { auditLogs } from '../schema/audit';
import { redactSensitiveFields, type AppendAuditLogInput } from '../stubs/audit';
import type { DbExecutor } from './executor';

export async function appendAuditLog(ex: DbExecutor, input: AppendAuditLogInput): Promise<{ id: string }> {
  const metadata = (redactSensitiveFields(input.metadata ?? {}) ?? {}) as Record<string, unknown>;
  const [row] = await ex
    .insert(auditLogs)
    .values({
      correlationId: input.correlationId,
      actorId: input.actorId,
      actorRealm: input.actorRealm,
      actorRole: input.actorRole,
      tenantType: input.tenantType,
      tenantId: input.tenantId,
      branchOrShopId: input.branchOrShopId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      outcome: input.outcome,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      metadataJson: metadata,
    })
    .returning({ id: auditLogs.id });
  if (!row) {
    throw new Error('Failed to append audit log entry');
  }
  return row;
}
