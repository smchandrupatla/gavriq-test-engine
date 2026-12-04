/**
 * Console edits survive a catalogue reseed.
 *
 * Seeded cases (seed-realistic-catalog.ts, import-sit-catalog.ts) are rewritten
 * from their catalogue definition on every seed — on an AUTO_SEED boot, a
 * SEED_SANDBENCH=true restart or a manual `npm run seed`. Without a record of
 * what a person changed, a title fixed in the console, a step reworded, a tag
 * added or a case removed would silently come back on the next restart.
 *
 * So the update route (PUT /api/v1/test-cases/:id) and the delete route record
 * the column names a person actually changed in test_cases.user_edited_fields,
 * and the seeds write every column through `keepEdited`: a column listed there
 * keeps the person's value, every other column takes the catalogue's. The
 * catalogue still owns what nobody touched (new steps, fixed endpoints), and
 * the person owns what they changed. Clearing the list (reset_to_catalog on the
 * update route) hands the case back to the catalogue on the next seed.
 */

/** Columns a person can change from the Test case form, the delete button or the API. */
export const EDITABLE_COLUMNS = [
  'name', 'description', 'objective', 'preconditions', 'steps', 'expected_results',
  'severity', 'priority', 'tags', 'lifecycle', 'owner_id', 'component', 'environment',
  'estimated_duration', 'visibility', 'automation_link', 'test_data', 'test_data_ref',
  'attachments', 'dependencies', 'flakiness_notes', 'known_workarounds', 'common_failure_causes',
  'execution_method', 'validation_rules', 'timeout_seconds', 'test_type', 'script', 'assertions', 'automation_status',
] as const;
export type EditableColumn = (typeof EDITABLE_COLUMNS)[number];

/**
 * A comparable form of a value: empty strings, empty arrays/objects and nulls are
 * "nothing", object keys are sorted. The Test case form sends every field back
 * on save (a step gets `testData: ''` and `attachments: []` it never had), so a
 * save that changes nothing a person can see must not count as an edit.
 */
function canon(v: unknown): unknown {
  if (v === undefined || v === null || v === '') return undefined;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.length ? v.map((x) => canon(x) ?? null) : undefined;
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) {
      const c = canon((v as Record<string, unknown>)[k]);
      if (c !== undefined) out[k] = c;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return v;
}
function norm(v: unknown): string {
  return JSON.stringify(canon(v) ?? null);
}

/** The editable columns whose value differs between two versions of a row. */
export function changedColumns(before: Record<string, unknown>, after: Record<string, unknown>): EditableColumn[] {
  return EDITABLE_COLUMNS.filter((c) => c in after && norm(before[c]) !== norm(after[c]));
}

/**
 * The SET expression for one column of a seed upsert: keep the stored value
 * when a person edited it, else take `incoming` (default EXCLUDED.<column>).
 * `table` is the upsert target's name as it appears in ON CONFLICT … DO UPDATE.
 */
export function keepEdited(column: EditableColumn, incoming = `EXCLUDED.${column}`, table = 'test_cases'): string {
  return `${column} = CASE WHEN '${column}' = ANY(${table}.user_edited_fields) THEN ${table}.${column} ELSE ${incoming} END`;
}
