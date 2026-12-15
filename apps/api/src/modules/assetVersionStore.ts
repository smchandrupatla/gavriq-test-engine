import { createHash } from "node:crypto";
import type pg from "pg";
import { prefixedId } from "../kernel/ids.ts";

/**
 * KAN-2531 (part of KAN-2525): stored, numbered asset versions.
 *
 * Until now an asset's versions were derived from the newest 200 audit rows, so a version number
 * could shift once an asset had more than 200 audited changes. This module writes one row in
 * `asset_versions` for every audit row that carries an after state, for the asset types that
 * registered here, in the SAME transaction as the change (called from writeAudit). The number is
 * permanent: it is never re-assigned, even when a version is hidden (deleted) afterwards.
 *
 * Maintenance: the version id exposed to the screen stays the audit event id (`audit_event_id`), so
 * View, Delete and Restore keep addressing the same key as before.
 */

/** A snapshot larger than this is not copied into asset_versions: the row records its size and
 *  checksum and is marked not restorable. The audit row still carries the full after state, so
 *  this limits the second copy, not the first. */
export const MAX_STORED_SNAPSHOT_BYTES = 512 * 1024;

const storedTypes = new Set<string>();

/** Opt an asset type in. Called once per type from registerAssetActivityRoutes at startup. */
export function registerStoredVersionType(resourceType: string): void {
  if (resourceType) storedTypes.add(resourceType);
}

export function isStoredVersionType(resourceType: string | undefined | null): boolean {
  return Boolean(resourceType) && storedTypes.has(resourceType as string);
}

export type StoredVersionInput = {
  tenantId: string;
  actorUserId?: string | null;
  resourceType: string;
  resourceId: string;
  auditEventId: string;
  action: string;
  snapshot: Record<string, unknown>;
};

/**
 * Allocates the next version number for one asset and stores the snapshot. The caller's client is
 * already inside the change's transaction; a per-asset advisory lock held to the end of that
 * transaction makes two concurrent changes get distinct, gap-free numbers. A failure here
 * propagates on purpose, so a change can never commit without its version.
 */
export async function recordStoredVersion(
  client: pg.PoolClient | pg.Pool,
  input: StoredVersionInput
): Promise<{ versionNo: number; restorable: boolean }> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `asset_versions:${input.tenantId}:${input.resourceType}:${input.resourceId}`,
  ]);
  const max = await client.query(
    `SELECT max(version_no) AS max_no FROM asset_versions WHERE tenant_id = $1 AND resource_type = $2 AND resource_id = $3`,
    [input.tenantId, input.resourceType, input.resourceId]
  );
  let versionNo: number;
  const maxNo = max.rows[0]?.max_no;
  if (maxNo === null || maxNo === undefined) {
    // First stored version of an asset that may already have audited changes from before this
    // table existed: continue from the number those would have had, so v3 stays v3.
    const legacy = await client.query(
      `SELECT count(*)::int AS n FROM audit_events
       WHERE (tenant_id IS NULL OR tenant_id = $1) AND resource_type = $2 AND resource_id = $3
         AND after_state IS NOT NULL AND id <> $4`,
      [input.tenantId, input.resourceType, input.resourceId, input.auditEventId]
    );
    versionNo = Number(legacy.rows[0]?.n ?? 0) + 1;
  } else {
    versionNo = Number(maxNo) + 1;
  }
  const json = JSON.stringify(input.snapshot);
  const sizeBytes = Buffer.byteLength(json, "utf8");
  const checksum = createHash("sha256").update(json).digest("hex");
  const restorable = sizeBytes <= MAX_STORED_SNAPSHOT_BYTES;
  await client.query(
    `INSERT INTO asset_versions (id, tenant_id, resource_type, resource_id, version_no, audit_event_id, action, actor_user_id, snapshot, size_bytes, checksum_sha256, restorable)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12)`,
    [
      prefixedId("avr"),
      input.tenantId,
      input.resourceType,
      input.resourceId,
      versionNo,
      input.auditEventId,
      input.action,
      input.actorUserId ?? null,
      restorable ? json : "{}",
      sizeBytes,
      checksum,
      restorable,
    ]
  );
  return { versionNo, restorable };
}
