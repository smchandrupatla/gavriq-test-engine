import type pg from "pg";
import { prefixedId } from "../kernel/ids.ts";
import { auditOrigin, markAuditRecorded } from "../kernel/requestContext.ts";
import { isStoredVersionType, recordStoredVersion } from "./assetVersionStore.ts";

/**
 * Appends one row to the append-only audit trail. A null client (callers that run without a
 * database) writes nothing; with a real client the INSERT is awaited and its failure propagates
 * to the caller on purpose, so a change can never look recorded when it was not.
 * `outcome`, `before` and `after` map to the columns migration 019 added (outcome,
 * before_state, after_state); callers that pass them get them persisted, not dropped.
 * Inside an API request the row also records where the request came from (request id, session id, IP, user agent;
 * columns from migration 019) and, for an API-key call, the key id in `detail.apiKeyId`; the request context supplies
 * them, so no call site passes them (KAN-2752). A successful write also marks the request as audited, which keeps
 * the response hook from raising `biz.audit.gap` for it.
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
    /**
     * Whether this row counts as the audit of the request's change, which keeps the response hook from raising biz.audit.gap
     * (default true). A row that only records a read, such as `<type>.viewed_override`, passes false: it must not hide a
     * later write on the same request that left no row of its own.
     */
    countsAsChangeAudit?: boolean;
  }
) {
  // Callers that run without a database (e.g. the standalone SecurityService unit tests)
  // pass null deliberately -- audit logging is best-effort and must never break the
  // operation it's auditing.
  if (!client) return;
  const auditId = prefixedId("aud");
  const origin = auditOrigin();
  const detail = origin.apiKeyId && !(event.detail && "apiKeyId" in event.detail) ? { ...(event.detail ?? {}), apiKeyId: origin.apiKeyId } : (event.detail ?? {});
  await client.query(
    `INSERT INTO audit_events (id, tenant_id, actor_user_id, action, resource_type, resource_id, detail, outcome, before_state, after_state, request_id, session_id, ip, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [
      auditId,
      event.tenantId ?? null,
      event.actorUserId ?? null,
      event.action,
      event.resourceType ?? null,
      event.resourceId ?? null,
      detail,
      event.outcome ?? "success",
      event.before ?? null,
      event.after ?? null,
      origin.requestId,
      origin.sessionId,
      origin.ip,
      origin.userAgent,
    ]
  );
  if (event.countsAsChangeAudit !== false) markAuditRecorded();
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
