import type pg from "pg";

/** Default schema file size cap for Import schema's Validate/Confirm upload (owner decision,
 *  2026-11-04): 1 MB, configurable per tenant via Configuration > Import schema limits. */
export const DEFAULT_IMPORT_SCHEMA_LIMITS = {
  maxFileSizeBytes: 1_048_576,
};

// Below this, nothing a real ISO 20022 schema needs would still parse; above it, a limit
// this screen's own hard ceiling (isoImport.ts's MAX_IMPORT_CHARS, 28M chars) would never
// actually enforce, defeating the point of a configurable, smaller, earlier-failing cap.
export const MIN_MAX_FILE_SIZE_BYTES = 10_240;
export const MAX_MAX_FILE_SIZE_BYTES = 10_485_760;

function clampFileSizeBytes(value: number): number {
  return Math.min(MAX_MAX_FILE_SIZE_BYTES, Math.max(MIN_MAX_FILE_SIZE_BYTES, Math.round(value)));
}

/** Merges a stored (possibly partial or absent) settings row onto the default, clamping
 *  maxFileSizeBytes to a sane range so a bad write can't disable the check entirely. */
export function effectiveImportSchemaLimits(stored?: Record<string, unknown> | null) {
  const raw = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  const value = Number(raw.maxFileSizeBytes);
  const maxFileSizeBytes = Number.isFinite(value) && value > 0 ? clampFileSizeBytes(value) : DEFAULT_IMPORT_SCHEMA_LIMITS.maxFileSizeBytes;
  return { maxFileSizeBytes };
}

export async function readImportSchemaLimits(pool: pg.Pool | null | undefined, tenantId: string | null | undefined) {
  if (!pool || !tenantId) return effectiveImportSchemaLimits();
  try {
    const { withTenant } = await import("../db/pool.ts");
    const rows = await withTenant(pool, tenantId, async (client) => {
      const result = await client.query(`SELECT value FROM platform_settings WHERE tenant_id = $1 AND key = 'import_schema_limits'`, [tenantId]);
      return result.rows;
    });
    return effectiveImportSchemaLimits(rows[0]?.value || null);
  } catch {
    return effectiveImportSchemaLimits();
  }
}

/** Throws on a real database failure (a PEER REVIEW caught that swallowing it here, like
 *  readImportSchemaLimits() does on a read, let a write that never actually persisted still
 *  report success) -- the caller (the PUT route) is the one place that can turn that into a
 *  502 the administrator sees, instead of a silent "Saved" that did not save anything. */
export async function writeImportSchemaLimits(pool: pg.Pool | null | undefined, tenantId: string, patch: Record<string, unknown>) {
  const next = effectiveImportSchemaLimits(patch);
  if (pool) {
    const { withTenant } = await import("../db/pool.ts");
    await withTenant(pool, tenantId, async (client) => {
      await client.query(
        `INSERT INTO platform_settings (tenant_id, key, value) VALUES ($1,'import_schema_limits',$2::jsonb)
         ON CONFLICT (tenant_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [tenantId, JSON.stringify(next)]
      );
    });
  }
  return next;
}

export function describeFileSize(bytes: number): string {
  if (bytes >= 1_048_576) {
    const mb = bytes / 1_048_576;
    return (Number.isInteger(mb) ? String(mb) : mb.toFixed(1)) + " MB";
  }
  return Math.max(1, Math.round(bytes / 1024)) + " KB";
}

/** Byte length, not character length (isoImport.ts's MAX_IMPORT_CHARS counts characters) --
 *  a multi-byte UTF-8 schema would otherwise be let through under its real on-disk size. */
export function checkFileSize(file: { fileName?: string; content?: string }, limitBytes: number) {
  const size = Buffer.byteLength(file.content || "", "utf8");
  if (size <= limitBytes) return { ok: true as const, size, limitBytes };
  return {
    ok: false as const,
    size,
    limitBytes,
    message: `${file.fileName || "This file"} is ${describeFileSize(size)}, over the configured ${describeFileSize(limitBytes)} limit. Choose a smaller file, or raise the limit in Configuration > Import schema limits.`,
  };
}
