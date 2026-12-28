/**
 * Evidence clean-up on a 3 GB evidence_blobs table must delete in small batches, pick blobs by age (indexed), and
 * match only the literal "evidence/_probe/" folder. One unbatched DELETE ran 34 seconds live and held up claims.
 * No database: the pool's query is replaced by a recorder.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pool } from '../apps/api/src/db/client.js';
import { PRUNE_BATCH, pruneEvidence, pruneOrphanBlobs } from '../apps/api/src/evidence-store.js';

/** Every DELETE of blobs answers with `batches` in turn (row counts), then 0. */
function record(batches: number[]) {
  const sql: string[] = [];
  (pool as any).query = async (text: string) => {
    sql.push(text);
    const n = /^DELETE FROM evidence_blobs/.test(text) ? batches.shift() ?? 0 : 0;
    return { rows: Array.from({ length: n }, () => ({ size_bytes: '10' })), rowCount: n };
  };
  return sql;
}

test('orphan blobs are deleted in batches until a short batch, filtered by age', async () => {
  const sql = record([PRUNE_BATCH, PRUNE_BATCH, 7]);
  assert.deepEqual(await pruneOrphanBlobs(), { files: 2 * PRUNE_BATCH + 7, bytes: (2 * PRUNE_BATCH + 7) * 10 });
  assert.equal(sql.length, 3);
  for (const s of sql) {
    assert.match(s, new RegExp(`LIMIT ${PRUNE_BATCH}\\)`));
    assert.match(s, /b\.created_at < now\(\)/);
  }
});

test('retention deletes probes only under the literal evidence/_probe/ folder, in batches', async () => {
  const sql = record([3, PRUNE_BATCH, 2]); // evidence blobs: one short batch; probes: a full one, then a short one
  const result = await pruneEvidence(14);
  assert.equal(result.files, 3);
  assert.equal(result.probe_files, PRUNE_BATCH + 2);
  const probes = sql.filter((s) => s.includes('_probe'));
  assert.equal(probes.length, 2);
  for (const s of probes) assert.ok(s.includes(String.raw`LIKE 'evidence/\_probe/%'`), s);
  assert.match(probes[0] ?? '', /created_at < now\(\)/);
});

test('the schema indexes evidence_blobs by created_at', () => {
  assert.match(readFileSync('apps/api/src/db/schema.sql', 'utf8'), /CREATE INDEX IF NOT EXISTS \w+ ON evidence_blobs\(created_at\)/);
});
