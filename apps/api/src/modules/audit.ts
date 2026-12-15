import type pg from "pg";
import { prefixedId } from "../kernel/ids.ts";
import { isStoredVersionType, recordStoredVersion } from "./assetVersionStore.ts";

/**
 * Appends one row to the append-only audit trail. A null client (callers that run without a
 * database) writes nothing; with a real client the INSERT is awaited and its failure propagates
 * to the caller on purpose, so a change can never look recorded when it was not.
 * `outcome`, `before` and `after` map to the columns migration 019 added (outcome,
 * before_state, after_state); callers that pass them get them persisted, not dropped.
 */
export async function writeAudit(
  client: pg.PoolClient | pg.Pool | null,
  event: {
    tenantId?: string | null;
    actorUserId?: string | null;
    action: string;
    resourceType?: string;
    resourceId?: string;
    detail?: Record<string, unknown>;
    /** How the audited operation ended; the column defaults to "success". */
    outcome?: "success" | "failed" | "denied";
    /** State before and after a change (before_state / after_state). */
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
  }
) {
  // Callers that run without a database (e.g. the standalone SecurityService unit tests)
  // pass null deliberately -- audit logging is best-effort and must never break the
  // operation it's auditing.
  if (!client) return;
  const auditId = prefixedId("aud");
  await client.query(
    `INSERT INTO audit_events (id, tenant_id, actor_user_id, action, resource_type, resource_id, detail, outcome, before_state, after_state)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      auditId,
      event.tenantId ?? null,
      event.actorUserId ?? null,
      event.action,
      event.resourceType ?? null,
      event.resourceId ?? null,
      event.detail ?? {},
      event.outcome ?? "success",
      event.before ?? null,
      event.after ?? null,
    ]
  );
  if (event.tenantId && event.resourceType && event.resourceId && event.after && isStoredVersionType(event.resourceType)) {
    await recordStoredVersion(client, {
      tenantId: event.tenantId,
      actorUserId: event.actorUserId ?? null,
      resourceType: event.resourceType,
      resourceId: event.resourceId,
      auditEventId: auditId,
      action: event.action,
      snapshot: event.after,
    });
  }
}

export async function writeAuthzDecision(
  client: pg.PoolClient | pg.Pool,
  event: {
    tenantId?: string | null;
    actorUserId?: string | null;
    permission: string;
    allowed: boolean;
    reason: string;
  }
) {
  await client.query(
    `INSERT INTO authorisation_decisions (id, tenant_id, actor_user_id, permission, allowed, reason)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [
      prefixedId("azn"),
      event.tenantId ?? null,
      event.actorUserId ?? null,
      event.permission,
      event.allowed,
      event.reason,
    ]
  );
}
