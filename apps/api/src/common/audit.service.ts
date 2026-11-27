import { Inject, Injectable } from '@nestjs/common';
import type { ActorContext, AuthRealm } from '@gifty/config';
import { appendAuditLog, type DatabaseHandle, type DbExecutor } from '@gifty/db';
import { DATABASE_TOKEN } from '../infra/infra.module';
import type { RequestMeta } from './request-context';

export interface AuditEntry {
  readonly action: string;
  readonly outcome: 'success' | 'failure' | 'denied';
  readonly actor: Pick<ActorContext, 'actorId' | 'realm' | 'role'> &
    Partial<Pick<ActorContext, 'partnerId' | 'merchantId' | 'shopId' | 'branchId'>>;
  readonly meta: RequestMeta;
  readonly targetType?: string;
  readonly targetId?: string;
  readonly metadata?: Record<string, unknown>;
}

export function anonymousActor(realm: AuthRealm, label: string): AuditEntry['actor'] {
  const role =
    realm === 'partner_staff'
      ? 'partner_cashier'
      : realm === 'merchant_staff'
        ? 'merchant_cashier'
        : realm === 'company_admin'
          ? 'company_auditor'
          : 'customer';
  return { actorId: label, realm, role };
}

@Injectable()
export class AuditService {
  constructor(@Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle) {}

  /** Append an audit row on the given executor (pass the open transaction to make it atomic). */
  async record(entry: AuditEntry, executor: DbExecutor = this.database.db): Promise<void> {
    const tenantType = entry.actor.partnerId ? 'partner' : entry.actor.merchantId ? 'merchant' : undefined;
    await appendAuditLog(executor, {
      correlationId: entry.meta.correlationId,
      actorId: entry.actor.actorId,
      actorRealm: entry.actor.realm,
      actorRole: entry.actor.role,
      tenantType,
      tenantId: entry.actor.partnerId ?? entry.actor.merchantId,
      branchOrShopId: entry.actor.shopId ?? entry.actor.branchId,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      outcome: entry.outcome,
      ipAddress: entry.meta.ipAddress,
      userAgent: entry.meta.userAgent,
      metadata: entry.metadata,
    });
  }
}
