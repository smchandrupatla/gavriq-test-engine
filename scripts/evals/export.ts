/**
 * Writes an eval's inputs from the engine database: evals/<target>/cases.jsonl.
 *   npx tsx scripts/evals/export.ts fixer-quality [--db-container gavriq-test-engine-sit-console-db-1]
 * Reads through `docker exec … psql`, as scripts/quality-loop.mjs does.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { labelFor, type Label } from '../../evals/lib/labels.js';
import { splitOf } from '../../evals/lib/split.js';
import type { FixerEvalCase } from '../../evals/fixer-quality/case.js';
import { findCaseSource } from '../../apps/api/src/routes/catalog-source.js';
import { reviewOf, type Analysis } from '../../apps/api/src/insights/analysis.js';
import type { InsightsEvalCase } from '../../evals/lib/runner.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** A password written into the case itself (not a reference such as ENV.password): such a case never leaves the database. */
export function hasLiteralPassword(text: string): boolean {
  return /password\s*[:=]\s*['"][^'"]{4,}['"]/i.test(text);
}

export function psqlJson<T>(container: string, sql: string): T {
  const out = execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'sitconsole', '-d', 'sitconsole', '-At', '-c', `set search_path=test_engine; ${sql}`],
    { encoding: 'utf8', maxBuffer: 256 << 20 });
  // The first line is psql's answer to `set` ("SET"); json_agg puts line breaks between rows, so the JSON is everything after it.
  const json = out.replace(/^SET\r?\n/, '').trim();
  return (json ? JSON.parse(json) : null) as T;
}

export function writeCases(target: string, rows: Array<{ id: string }>): void {
  rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  writeFileSync(path.join(ROOT, 'evals', target, 'cases.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const dev = rows.filter((r) => splitOf(r.id) === 'dev').length;
  console.log(`wrote evals/${target}/cases.jsonl: ${rows.length} cases (dev ${dev}, holdout ${rows.length - dev})`);
}

export type ProposalRow = Omit<FixerEvalCase, 'id' | 'label' | 'before_source' | 'proven_after'> & {
  before_source: string | null; after_source: string | null; created_at: string; rewritten_since: boolean;
};

/**
 * Per case and focus, the newest proposal that has a label (design: "the latest labelled proposal"); a newer one
 * rejected for a reason outside the rewrite does not hide it. An applied proposal's rewrite is the proven one.
 */
export function latestLabelled(rows: ProposalRow[]): Array<{ row: ProposalRow; label: Label; proven_after?: string }> {
  const byNewest = [...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  const out = new Map<string, { row: ProposalRow; label: Label; proven_after?: string }>();
  for (const row of byNewest) {
    const id = `${row.case_key}#${row.focus}`;
    if (out.has(id)) continue;
    const flaky = (row.rationale_inputs as { flaky?: { loadOnly?: unknown } }).flaky;
    const label = labelFor(row.status, row.reason, row.focus, flaky?.loadOnly === true);
    if (!label) continue;
    out.set(id, { row, label, ...(row.status === 'applied' && row.after_source ? { proven_after: row.after_source } : {}) });
  }
  return [...out.values()].sort((a, b) => (a.row.case_key < b.row.case_key ? -1 : a.row.case_key > b.row.case_key ? 1 : a.row.focus < b.row.focus ? -1 : 1));
}

function exportFixerQuality(container: string): void {
  const rows = psqlJson<ProposalRow[] | null>(container, `
    select json_agg(t) from (
      select f.case_key, f.source_file, coalesce(f.rationale_inputs->>'focus', 'checkpoints') as focus, f.before_source,
        f.after_source, f.rationale_inputs, f.status, f.reason, f.created_at,
        exists (select 1 from fix_proposals p where p.case_key = f.case_key and p.status = 'applied' and p.created_at > f.created_at) as rewritten_since
      from fix_proposals f
      where f.rationale_inputs->>'source' = 'quality_review' and f.status in ('applied', 'rejected', 'no_change')) t`) ?? [];
  const picked = latestLabelled(rows);
  const groups = new Set(rows.map((r) => `${r.case_key}#${r.focus}`)).size;
  let password = 0, noText = 0, fromCatalogue = 0;
  const kept: FixerEvalCase[] = [];
  for (const { row: { rewritten_since, after_source: _after, created_at: _at, ...r }, label, proven_after } of picked) {
    // A declined proposal stores no case text. The fixer read the catalogue, so the catalogue's text is what it saw,
    // unless a rewrite has been applied to the case since.
    let text = r.before_source;
    if (!text && r.status === 'no_change' && !rewritten_since) { text = findCaseSource(r.case_key)?.text ?? null; if (text) fromCatalogue++; }
    if (!text) { noText++; continue; }
    if (hasLiteralPassword(text)) { password++; continue; }
    if (proven_after && hasLiteralPassword(proven_after)) { password++; continue; }
    kept.push({ id: `${r.case_key}#${r.focus}`, ...r, before_source: text, label, ...(proven_after ? { proven_after } : {}) });
  }
  console.log(`read ${rows.length} proposals for ${groups} cases; left out ${groups - picked.length} with no labelled proposal (rejected only for reasons outside the rewrite), ` +
    `${noText} with no case text, ${password} with a literal password; ${fromCatalogue} declined cases took their text from the catalogue`);
  writeCases('fixer-quality', kept);
}

function exportInsightsReview(container: string): void {
  const rows = psqlJson<Array<{ app: string; version: number; snapshot: InsightsEvalCase['snapshot']; prev: { version: number; created_at: string; kpis: unknown; analysis: Analysis } | null }> | null>(container, `
    select json_agg(t) from (
      select a.key as app, q.version, q.snapshot,
        (select json_build_object('version', p.version, 'created_at', p.created_at, 'kpis', p.snapshot->'kpis', 'analysis', p.analysis)
           from quality_insights p where p.application_id = q.application_id and p.status = 'ready' and p.version < q.version
           order by p.version desc limit 1) as prev
      from quality_insights q join applications a on a.id = q.application_id
      where q.status = 'ready' and q.snapshot is not null
      order by a.key, q.version) t`) ?? [];
  writeCases('insights-review', rows.map((r) => ({
    id: `${r.app}#v${r.version}`, label: 'either' as const, focus: 'review', snapshot: r.snapshot,
    previous: r.prev ? reviewOf(r.prev.version, new Date(r.prev.created_at).toISOString(), r.prev.kpis as never, r.prev.analysis) : null,
  })));
}

const TARGETS: Record<string, (container: string) => void> = { 'fixer-quality': exportFixerQuality, 'insights-review': exportInsightsReview };

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  const target = args[0] ?? '';
  const i = args.indexOf('--db-container');
  const container = i >= 0 ? args[i + 1]! : 'gavriq-test-engine-sit-console-db-1';
  const run = TARGETS[target];
  if (!run) { console.error(`usage: npx tsx scripts/evals/export.ts <${Object.keys(TARGETS).join('|')}> [--db-container name]`); process.exit(2); }
  run(container);
}
