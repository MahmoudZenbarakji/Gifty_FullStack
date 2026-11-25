import type { AuthRealm } from '@gifty/config';
import type { GiftyDatabase } from '../client';
import { auditLogs } from '../schema/audit';

const SENSITIVE_KEY_PATTERN = /(card.?code|pin|otp|password|secret|token|authorization|cvv)/i;

export function redactSensitiveFields(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveFields(item));
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = redactSensitiveFields(val);
    }
  }
  return out;
}

export interface AppendAuditLogInput {
  readonly correlationId: string;
  readonly actorId: string;
  readonly actorRealm: AuthRealm;
  readonly actorRole: string;
  readonly tenantType?: 'merchant' | 'partner' | 'company';
  readonly tenantId?: string;
  readonly branchOrShopId?: string;
  readonly action: string;
  readonly targetType?: string;
  readonly targetId?: string;
  readonly outcome: 'success' | 'failure' | 'denied';
  readonly ipAddress?: string;
  readonly userAgent?: string;
  readonly metadata?: Record<string, unknown>;
}

/**
 * Append-only audit log writer stub. Sensitive fields in metadata are recursively redacted.
 */
export async function appendAuditLogStub(
  db: GiftyDatabase,
  input: AppendAuditLogInput,
): Promise<{ id: string }> {
  const sanitizedMetadata = (redactSensitiveFields(input.metadata ?? {}) ?? {}) as Record<
    string,
    unknown
  >;

  const [row] = await db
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
      metadataJson: sanitizedMetadata,
    })
    .returning({ id: auditLogs.id });

  if (!row) {
    throw new Error('Failed to append audit log entry');
  }

  return row;
}
