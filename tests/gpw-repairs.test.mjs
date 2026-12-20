import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { repairFor, commitVerified } from '../scripts/gpw-repairs.mjs';

const file = 'apps/api/src/catalog/sandbench-cases.ts';
const key = 'SB-END-DBVIEWER-TABLES-SOAK';
const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
  .replace(/(key: 'SB-END-DBVIEWER-TABLES-SOAK'.*?api\/tables', )viewerCatalogue: true, /, '$1');
const updated = '2026-12-16T10:20:30.123456+00:00';
const failed = { key, run: 'campaign-1', worker: 'gpw-a', status: 'failed', streak: 0, version: 2, updated,
  message: 'perf GET http://host.docker.internal:8090/api/tables: 0/150 requests succeeded (HTTP 401)',
  metrics: { total_requests: 150, success: 0, failed: 150, http_status_counts: { 401: 150 } } };
const ids = Array.from({ length: 10 }, (_, i) => '00000000-0000-4000-8000-00000000000' + i);
const passed = { ...failed, ids, status: 'passed', streak: 10, run: 'campaign-11', version: 3, updated: '2026-12-17T10:20:30+00:00' };

function fixture(t) {
  const cwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'gpw-test-'));
  process.chdir(dir);
  t.after(() => { process.chdir(cwd); rmSync(dir, { recursive: true, force: true }); });
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'campaign');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.autocrlf', 'false');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source);
  git('add', file);
  git('commit', '-qm', 'fixture');
  let record;
  const sql = query => {
    if (query.includes('UPDATE test_cases')) {
      assert.match(query, /version\s*=\s*2/);
      assert.ok(query.includes(updated) && query.includes(key) && query.includes('sand-bench'));
      assert.ok(query.includes('user_edited_fields') && query.includes('viewer_catalogue'));
      assert.ok(query.includes('p95_ms') && query.includes('timeout_seconds'));
      assert.equal(record, undefined, 'second mutation');
      record = { version: passed.version, updated: passed.updated };
    }
    if (query.includes('execution_results')) {
      assert.match(query, /r.verdict = 'pass'/);
      assert.match(query, /r.status = 'passed'/);
      assert.match(query, /sand-bench-local/);
      assert.match(query, /e.started_at >= test_cases.updated_at/);
      assert.match(query, /ORDER BY e.finished_at DESC, e.id DESC LIMIT 10/);
      assert.match(query, /'queued', 'running', 'preparing'/);
      return [{ ...record, ids, pending: false }];
    }
    return record ? [record] : [];
  };
  return { git, sql };
}

test('requires a complete batch of 150 matching 401s for this specific case', () => {
  for (const change of [{ key: 'OTHER' }, { status: 'passed' }, { metrics: null },
    { metrics: { ...failed.metrics, http_status_counts: { 401: 149, 500: 1 } } },
    { message: failed.message.replace('GET', 'POST') }, { message: failed.message.replace('/tables', '/other') }]) {
    assert.equal(repairFor({ ...failed, ...change }, assert.fail), null);
  }
});

test('only the verified change is committed and the real index retains unrelated staged work', t => {
  const { git, sql } = fixture(t);
  writeFileSync('other', 'keep staged');
  git('add', 'other');
  assert.equal(repairFor(failed, sql).type, 'repaired');
  const patched = readFileSync(file, 'utf8');
  assert.equal(patched, source.replace(/(key: 'SB-END-DBVIEWER-TABLES-SOAK'.*?api\/tables', )/, '$1viewerCatalogue: true, '));
  assert.equal(repairFor(failed, sql), null);
  for (const change of [{ streak: 9 }, { status: 'failed' }, { version: 4 }, { updated }]) {
    assert.notEqual(commitVerified({ ...passed, ...change }, sql)?.type, 'committed');
  }
  assert.notEqual(commitVerified(passed, () => [])?.type, 'committed');
  writeFileSync(file, patched + '// unrelated');
  assert.notEqual(commitVerified(passed, sql)?.type, 'committed');
  writeFileSync(file, patched);
  assert.equal(commitVerified(passed, sql).type, 'committed');
  assert.equal(git('diff', '--name-only', 'HEAD^', 'HEAD'), file);
  assert.equal(git('diff', '--cached', '--name-only'), 'other');
  assert.equal(git('diff', '--name-only'), '');
  assert.ok(git('log', '-1', '--format=%B').includes(ids.join('\n')));
  assert.deepEqual(JSON.parse(readFileSync('.tmp/harness-evidence/gpw-ten/repair-' + key + '.json')).ids, ids);
  assert.equal(commitVerified(passed, sql), null);
});

test('a stale or pending result set blocks the commit', t => {
  const { git, sql } = fixture(t);
  repairFor(failed, sql);
  const base = git('rev-parse', 'HEAD');
  for (const change of [{ ids: null }, { pending: true }, { ids: [...ids].reverse() }, { ids: ids.slice(1) }]) {
    const result = commitVerified(passed, q => [{ ...sql(q)[0], ...change }]);
    assert.equal(result.type, 'blocked');
  }
  assert.equal(commitVerified({ ...passed, ids: Array(10).fill(ids[0]) }, sql).type, 'blocked');
  assert.equal(git('rev-parse', 'HEAD'), base);
});

test('pre-existing catalogue edits and a stale database cannot be overwritten', t => {
  fixture(t);
  writeFileSync(file, source + '// unrelated');
  assert.equal(repairFor(failed, assert.fail).type, 'blocked');
  writeFileSync(file, source);
  assert.equal(repairFor(failed, () => []).type, 'blocked');
  assert.equal(readFileSync(file, 'utf8'), source);
});

test('a lost SQL reply resumes using the durable repair marker without repeating the update', t => {
  const { sql } = fixture(t);
  assert.throws(() => repairFor(failed, q => {
    const result = sql(q);
    if (q.includes('UPDATE test_cases')) throw Error('lost reply');
    return result;
  }), /lost reply/);
  assert.equal(readFileSync(file, 'utf8'), source);
  assert.equal(commitVerified({ ...passed, streak: 1 }, sql).type, 'repaired');
  assert.equal(commitVerified(passed, sql).type, 'committed');
});

test('a concurrent edit during database verification stays out of history', t => {
  const { git, sql } = fixture(t);
  repairFor(failed, sql);
  const base = git('rev-parse', 'HEAD');
  const result = commitVerified(passed, q => {
    writeFileSync(file, readFileSync(file, 'utf8') + '// concurrent work');
    return sql(q);
  });
  assert.equal(result.type, 'blocked');
  assert.equal(git('rev-parse', 'HEAD'), base);
});
