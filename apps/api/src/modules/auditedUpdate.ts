import type pg from "pg";
import { withTenant } from "../db/pool.ts";
import { writeAudit } from "./audit.ts";

export type FieldChange = { field: string; old: unknown; new: unknown };

const HOUSEKEEPING_COLUMNS = new Set(["updated_at", "etag"]);

function diffRows(before: Record<string, unknown>, after: Record<string, unknown>): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const key of Object.keys(after)) {
    if (HOUSEKEEPING_COLUMNS.has(key)) continue;
    const oldVal = before[key];
    const newVal = after[key];
    if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) changes.push({ field: key, old: oldVal, new: newVal });
  }
  return changes;
}

export async function auditedUpdate(
  client: pg.PoolClient | pg.Pool,
  input: {
    tenantId?: string | null;
    actorUserId?: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    extraDetail?: Record<string, unknown>;
  }
) {
  const changes = diffRows(input.before, input.after);
  if (!changes.length && !input.extraDetail) return;
  // The whole rows go to before_state / after_state (migration 019); detail keeps the diff.
  await writeAudit(client, {
    tenantId: input.tenantId,
    actorUserId: input.actorUserId,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    detail: { changes, ...input.extraDetail },
    before: input.before,
    after: input.after,
  });
}

export async function auditedCreate(
  client: pg.PoolClient | pg.Pool,
  input: {
    tenantId?: string | null;
    actorUserId?: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    row: Record<string, unknown>;
  }
) {
  await writeAudit(client, {
    tenantId: input.tenantId,
    actorUserId: input.actorUserId,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    detail: { created: input.row },
    after: input.row,
  });
}

export async function auditedDelete(
  client: pg.PoolClient | pg.Pool,
  input: {
    tenantId?: string | null;
    actorUserId?: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    row: Record<string, unknown>;
  }
) {
  await writeAudit(client, {
    tenantId: input.tenantId,
    actorUserId: input.actorUserId,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    detail: { deleted: input.row },
    before: input.row,
  });
}

// Deliberately minimal detail (no row snapshot) -- a view happens on every drawer open,
// so the row's full contents would otherwise be duplicated into audit_events on every click.
async function auditedView(
  client: pg.PoolClient | pg.Pool,
  input: { tenantId?: string | null; actorUserId?: string | null; resourceType: string; resourceId: string }
) {
  await writeAudit(client, {
    tenantId: input.tenantId,
    actorUserId: input.actorUserId,
    action: `${input.resourceType}.view`,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
  });
}

// Convenience wrapper for GET-by-id route handlers, which have a pool (not an
// already-open transaction client) in scope -- avoids repeating a withTenant wrapper
// at every one of the ~7 GET-by-id routes that need to log a view.
export async function auditedViewByPool(
  pool: pg.Pool,
  input: { tenantId: string; actorUserId?: string | null; resourceType: string; resourceId: string }
) {
  await withTenant(pool, input.tenantId, (client) => auditedView(client, input));
}
