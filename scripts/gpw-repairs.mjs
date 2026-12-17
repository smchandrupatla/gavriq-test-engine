// Synchronous, single-writer campaign repairs. Each rule owns its evidence,
// source transformation and database predicates. No fallback for unknown cases.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const catalogue = 'apps/api/src/catalog/sandbench-cases.ts';
const directory = '.tmp/harness-evidence/gpw-ten';
const soak = 'SB-END-DBVIEWER-TABLES-SOAK';
const before = "urlVar: '{{dbviewer}}/api/tables', requests: 150, concurrency: 2, p95: 2000, errPct: 2, suite: 'sb-endurance', timeout: 240, description: 'Bounded soak of schema introspection.' })";
const precondition = 'The worker can reach the database viewer and has permission to read its table list. If the viewer requires sign-in, configure the worker with the viewer credential before the run.';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 ** 2 });
const hash = text => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
const blocked = (key, reason) => ({ type: 'blocked', key, reason });

const registry = new Map([[soak, {
  matches({ status, message, metrics }) {
    return status === 'failed' &&
      /^perf GET https?:\/\/[\w.-]+(?::\d+)?\/api\/tables: 0\/150 requests succeeded \(HTTP 401\)$/.test(message) &&
      metrics?.total_requests === 150 && metrics.failed === 150 && metrics.success === 0 &&
      metrics.http_status_counts?.[401] === 150 && Object.keys(metrics.http_status_counts).length === 1;
  },
  patch(text) {
    const lines = text.split('\n').filter(line => line.includes(soak));
    if (lines.length !== 1 || !lines[0].trimStart().startsWith("perfCase({ key: '" + soak + "', name: 'DB viewer table catalogue soak: 150 requests', " + before) ||
        !text.includes(precondition) || !text.includes('opts.viewerCatalogue ? { viewer_catalogue: true }')) return null;
    return text.replace(lines[0], lines[0].replace("api/tables', requests:", "api/tables', viewerCatalogue: true, requests:"));
  },
  query(state, update) {
    const rules = { url: '{{dbviewer}}/api/tables', method: 'GET', requests: 150, concurrency: 2,
      sla: { p95_ms: 2000, error_rate_pct: 2 } };
    if (!update) rules.viewer_catalogue = true;
    const filter = `key = '${soak}' AND application_id = (SELECT id FROM applications WHERE key = 'sand-bench')
      AND lifecycle = 'active' AND suspended_at IS NULL AND execution_method = 'performance'
      AND test_type = 'performance' AND timeout_seconds = 240 AND coalesce(script,'') = ''
      AND NOT (user_edited_fields && ARRAY['validation_rules','preconditions'])
      AND validation_rules - 'data_profile' - 'atomicity_note' = ${quote(JSON.stringify(rules))}::jsonb`;
    const result = "json_build_object('version',version,'updated',updated_at)";
    if (!update) return `SELECT ${result} FROM test_cases WHERE ${filter}
      AND updated_by = ${quote(state.marker)} AND version = ${state.version + 1}
      AND preconditions = ${quote(precondition)}`;
    return `UPDATE test_cases SET validation_rules = validation_rules || '{"viewer_catalogue":true}'::jsonb,
      preconditions = ${quote(precondition)}, updated_by = ${quote(state.marker)}, version = version + 1, updated_at = now()
      WHERE ${filter} AND version = ${state.version} AND updated_at = ${quote(state.updated)}::timestamptz
      AND preconditions = 'Target surface deployed; worker has network path to it.'
      RETURNING ${result}`;
  },
}]]);

function load(key) {
  const path = `${directory}/repair-${key}.json`;
  if (!existsSync(path)) return null;
  const state = JSON.parse(readFileSync(path, 'utf8'));
  if (!Number.isSafeInteger(state.version) || state.version < 1) throw Error('Invalid GPW repair revision');
  return state;
}

function save(key, state) {
  mkdirSync(directory, { recursive: true });
  const path = `${directory}/repair-${key}.json`;
  writeFileSync(path + '.new', JSON.stringify(state) + '\n', { flush: true });
  renameSync(path + '.new', path);
}

function inputs() {
  const branch = git('branch', '--show-current').trim();
  const head = git('show', 'HEAD:' + catalogue);
  const work = readFileSync(catalogue, 'utf8');
  const staged = git('diff', '--cached', '--name-only', '--', catalogue).trim();
  return { branch, head, work, staged };
}

export function repairFor(row, sql) {
  const { key, version, updated, run, worker } = row;
  const rule = registry.get(key);
  if (!rule || !rule.matches(row) || !Number.isSafeInteger(version) || !updated || !run || !worker) return null;
  let state = load(key);
  if (state?.applied || state?.committed) return null;
  const { branch, head, work, staged } = inputs();
  const patch = rule.patch(head);
  if (!branch || staged || !patch || (state && (state.branch !== branch || state.base !== hash(head))) ||
      (hash(work) !== hash(head) && !(state && hash(work) === hash(patch)))) {
    return blocked(key, 'Catalogue, index or local branch changed');
  }
  if (!state) {
    state = { branch, base: hash(head), target: hash(patch), version, updated, run, worker, marker: 'gpw-ten-' + randomUUID() };
    save(key, state);
  }
  // The marker identifies our write even if the client lost the UPDATE reply.
  return finishRepair(key, rule, state, work, sql, row);
}

function finishRepair(key, rule, state, work, sql, row) {
  let [record] = sql(rule.query(state, false));
  if (!record && row.run === state.run && row.version === state.version && row.updated === state.updated) {
    [record] = sql(rule.query(state, true));
  }
  if (!record || record.version !== state.version + 1 || !record.updated) return blocked(key, 'Database definition changed');
  if (hash(work) === state.base) {
    const target = rule.patch(work);
    if (!target || hash(target) !== state.target || readFileSync(catalogue, 'utf8') !== work) return blocked(key, 'Catalogue changed');
    const temp = directory + '/catalogue.new';
    writeFileSync(temp, target, { flush: true });
    renameSync(temp, catalogue);
  }
  state.applied = record;
  save(key, state);
  return { type: 'repaired', key, ...record, run: state.run, worker: state.worker };
}

export function commitVerified(row, sql) {
  const { key, version, updated, status, streak, run, worker } = row;
  const rule = registry.get(key);
  if (!rule) return null;
  const state = load(key);
  if (!state || state.committed) return null;
  if (!state.applied) {
    // A restart may see the new database revision before the file was saved.
    if (version !== state.version + 1) return null;
    const { branch, head, work, staged } = inputs();
    if (branch !== state.branch || staged || hash(head) !== state.base ||
        ![state.base, state.target].includes(hash(work))) return blocked(key, 'Catalogue changed during recovery');
    return finishRepair(key, rule, state, work, sql, row);
  }
  if (status !== 'passed' || !Number.isSafeInteger(streak) || streak < 10 || !run || !worker || run === state.run ||
      version !== state.applied.version || updated !== state.applied.updated) return null;
  const { branch, head, work, staged } = inputs();
  if (branch !== state.branch || staged || hash(work) !== state.target) return blocked(key, 'Catalogue, index or local branch changed');
  const subject = 'Fix ' + key + ' viewer access after ten verified passes';
  if (hash(head) === state.target && git('log', '-1', '--format=%s', '--', catalogue).trim() === subject) {
    state.committed = git('log', '-1', '--format=%H', '--', catalogue).trim();
    save(key, state);
    return null;
  }
  if (hash(head) !== state.base || !rule.patch(head) || hash(rule.patch(head)) !== state.target) return blocked(key, 'Catalogue base changed');
  if (row.ids?.length !== 10 || new Set(row.ids).size !== 10) return blocked(key, 'Missing distinct execution IDs');
  const proof = `'ids', (SELECT array_agg(id ORDER BY finished_at DESC, id DESC)
      FILTER (WHERE passed) FROM (
        SELECT e.id,e.finished_at,e.status<>'cancelled' AND
          (SELECT count(*)=1 AND bool_and(r.status = 'passed' AND r.verdict = 'pass')
           FROM execution_results r WHERE r.execution_id=e.id AND r.test_case_id=test_cases.id) AS passed
        FROM executions e WHERE e.environment_id=(SELECT id FROM environments WHERE key='sand-bench-local')
          AND test_cases.id=ANY(e.test_case_ids) AND e.started_at >= test_cases.updated_at
          AND e.finished_at IS NOT NULL ORDER BY e.finished_at DESC, e.id DESC LIMIT 10
      ) ten),
    'pending', EXISTS (SELECT 1 FROM executions e WHERE test_cases.id=ANY(e.test_case_ids)
      AND e.environment_id=(SELECT id FROM environments WHERE key='sand-bench-local')
      AND e.status IN ('queued', 'running', 'preparing'))`;
  const [record] = sql(rule.query(state, false).replace("'updated',updated_at)", "'updated',updated_at," + proof + ")"));
  if (record?.version !== version || record.updated !== updated) return blocked(key, 'Repaired database revision changed');
  if (record.pending !== false || JSON.stringify(record.ids)!==JSON.stringify(row.ids))
    return blocked(key,'The latest ten executions changed or work is pending');
  const current = inputs();
  if (current.branch !== branch || current.staged || current.head !== head || current.work !== work) {
    return blocked(key, 'Catalogue, index or local branch changed during verification');
  }
  // --only confines the commit to this path and updates the real index for it.
  state.ids = row.ids;
  save(key, state);
  git('commit', '--only', '-m', subject, '-m', row.ids.join('\n'), '--', catalogue);
  state.committed = git('rev-parse', 'HEAD').trim();
  save(key, state);
  return { type: 'committed', key, commit: state.committed, run, worker, streak };
}
