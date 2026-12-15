/**
 * What was made from a stored scheme (KAN-2626).
 *
 * A message definition points at its scheme through `field_values.schemaId` (the scheme's
 * import job id). A dataset made from that definition keeps the definition id and the exact
 * definition template (`definition_snapshot`, whose `schemaRef` is the scheme id), so it still
 * depends on the scheme after the definition itself is deleted. A data feeder lists the
 * datasets it sends from. Deleting a scheme while any of those exist would leave them pointing
 * at nothing, so Delete refuses and lists them instead.
 *
 * Ownership (data belongs to its creator): the refusal always counts every dependent in the
 * tenant, but names only the ones the caller may view; the rest are reported as a number.
 */
import type pg from "pg";
import { withTenant, type TenantScope } from "../db/pool.ts";

/** The most dependents named in a refusal. The rest are only counted. */
const MAX_LISTED_DEPENDENTS = 20;
/** The most rows read per kind, so a scheme used a very large number of times cannot make the lookup heavy. */
const LOOKUP_LIMIT = 1000;

type SchemeDependentKind = "message definition" | "dataset" | "data feeder";
type SchemeDependent = { kind: SchemeDependentKind; id: string; name: string };
export type SchemeDependents = {
  /** Every dependent in the tenant. */
  total: number;
  /** Up to MAX_LISTED_DEPENDENTS the caller may view. */
  listed: SchemeDependent[];
  /** Dependents the caller may not view (counted, never named). */
  hidden: number;
  /** How many there are of each kind, hidden ones included. */
  byKind: Record<SchemeDependentKind, number>;
};

type Row = { id: string; name: string };

/** Definitions, then the datasets made from them (or from a snapshot naming the scheme), then the feeders sending those datasets. */
export async function collectDependents(client: pg.PoolClient, tenantId: string, schemeId: string): Promise<SchemeDependent[]> {
  const definitions = await client.query<Row>(
    `SELECT id, name FROM message_definitions
      WHERE tenant_id = $1 AND deleted_at IS NULL AND field_values->>'schemaId' = $2
      ORDER BY name, id LIMIT ${LOOKUP_LIMIT}`,
    [tenantId, schemeId]
  );
  const datasets = await client.query<Row>(
    `SELECT id, name FROM datasets
      WHERE tenant_id = $1 AND deleted_at IS NULL
        AND (definition_id = ANY($2::text[]) OR definition_snapshot @> $3::jsonb)
      ORDER BY name, id LIMIT ${LOOKUP_LIMIT}`,
    [tenantId, definitions.rows.map((row) => row.id), JSON.stringify({ definitions: [{ schemaRef: schemeId }] })]
  );
  const feeders = datasets.rows.length
    ? await client.query<Row>(
        `SELECT id, name FROM data_feeders
          WHERE tenant_id = $1
            AND CASE WHEN jsonb_typeof(datasets) = 'array'
                     THEN EXISTS (SELECT 1 FROM jsonb_array_elements(datasets) item WHERE item->>'datasetId' = ANY($2::text[]))
                     ELSE false END
          ORDER BY name, id LIMIT ${LOOKUP_LIMIT}`,
        [tenantId, datasets.rows.map((row) => row.id)]
      )
    : { rows: [] as Row[] };
  return [
    ...definitions.rows.map((row) => ({ kind: "message definition" as const, id: row.id, name: row.name })),
    ...datasets.rows.map((row) => ({ kind: "dataset" as const, id: row.id, name: row.name })),
    ...feeders.rows.map((row) => ({ kind: "data feeder" as const, id: row.id, name: row.name })),
  ];
}

function collect(pool: pg.Pool, scope: TenantScope, tenantId: string, schemeId: string): Promise<SchemeDependent[]> {
  return withTenant(pool, scope, (client) => collectDependents(client, tenantId, schemeId));
}

/**
 * @param viewer the caller's own data scope; omitted (or an administrator) means every dependent may be named
 */
export async function findSchemeDependents(pool: pg.Pool, tenantId: string, schemeId: string, viewer?: TenantScope): Promise<SchemeDependents> {
  const all = await collect(pool, tenantId, tenantId, schemeId);
  const restricted = viewer !== undefined && typeof viewer !== "string" && !viewer.seesAll;
  const visible = restricted ? await collect(pool, viewer, tenantId, schemeId) : all;
  const allIds = new Set(all.map((row) => row.id));
  const mine = visible.filter((row) => allIds.has(row.id));
  const byKind: Record<SchemeDependentKind, number> = { "message definition": 0, dataset: 0, "data feeder": 0 };
  for (const row of all) byKind[row.kind] += 1;
  return { total: all.length, listed: mine.slice(0, MAX_LISTED_DEPENDENTS), hidden: all.length - mine.length, byKind };
}

/** The refusal text: what the scheme is, what depends on it, and what to do. */
export function schemeInUseMessage(code: string, dependents: SchemeDependents): string {
  const named = dependents.listed.map((row) => `${row.kind} "${row.name}"`);
  const more = dependents.listed.length < dependents.total - dependents.hidden ? dependents.total - dependents.hidden - dependents.listed.length : 0;
  if (more > 0) named.push(`and ${more} more`);
  if (dependents.hidden > 0) named.push(`${named.length ? "and " : ""}${dependents.hidden} more you cannot view`);
  return `Scheme ${code} is still in use and was not deleted. It is used by ${named.join(", ")}. Delete or change those first, then delete the scheme.`;
}
