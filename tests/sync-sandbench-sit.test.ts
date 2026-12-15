import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { sync, check, hashContent, gitSource } from '../scripts/sync-sandbench-sit.mjs';

const SYNCED = ['sit/cases', 'tests/helpers/r1.mjs'];

function put(root: string, rel: string, body: string) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), body);
}

describe('sync-sandbench-sit', () => {
  let src = '';
  let dest = '';

  beforeEach(() => {
    src = mkdtempSync(path.join(os.tmpdir(), 'sbe-src-'));
    dest = mkdtempSync(path.join(os.tmpdir(), 'te-dest-'));
    put(src, 'sit/cases/00-health.sit.ts', 'health\n');
    put(src, 'sit/cases/71-e2e.sit.ts', 'e2e\n');
    put(src, 'tests/helpers/r1.mjs', 'r1\n');
    put(dest, 'sit/cases/90-agents.sit.ts', 'engine only\n');
  });

  it('syncs the use-case inventory required to name generated application tests', () => {
    const synced = ['docs/use-cases/test-cases.json'];
    put(src, synced[0]!, '{"cases":[]}\n');
    const result = sync({ src, dest, synced });
    assert.equal(result.copied, 1);
    assert.equal(readFileSync(path.join(dest, synced[0]!), 'utf8'), '{"cases":[]}\n');
    assert.equal(check({ src, dest, synced }).clean, true);
  });

  // Cases import application code (the rule engine, the generator). Without those files the case cannot even load,
  // and it reports as a product failure.
  it('copies the application files the synced cases import, and theirs, and removes them when no longer imported', () => {
    put(src, 'sit/cases/80-rules.sit.ts', "import { a } from '../../apps/api/src/modules/a.ts';\nconst x = await import('../../scripts/b.mjs');\n");
    put(src, 'apps/api/src/modules/a.ts', "export { c } from './c.js';\n");
    put(src, 'apps/api/src/modules/c.ts', 'export const c = 1;\n');
    put(src, 'scripts/b.mjs', 'export const b = 1;\n');
    put(src, 'apps/api/src/modules/unused.ts', 'export const u = 1;\n');
    sync({ src, dest, synced: SYNCED });
    for (const f of ['apps/api/src/modules/a.ts', 'apps/api/src/modules/c.ts', 'scripts/b.mjs']) assert.ok(existsSync(path.join(dest, f)), f);
    assert.equal(existsSync(path.join(dest, 'apps/api/src/modules/unused.ts')), false);
    assert.equal(check({ src, dest, synced: SYNCED }).clean, true);
    rmSync(path.join(src, 'sit/cases/80-rules.sit.ts'));
    sync({ src, dest, synced: SYNCED });
    assert.equal(existsSync(path.join(dest, 'apps/api/src/modules/c.ts')), false);
  });

  it('copies synced files and keeps engine-only cases', () => {
    const r = sync({ src, dest, synced: SYNCED, sourceCommit: 'abc' });
    assert.equal(r.copied, 3);
    assert.equal(readFileSync(path.join(dest, 'sit/cases/71-e2e.sit.ts'), 'utf8'), 'e2e\n');
    assert.ok(existsSync(path.join(dest, 'sit/cases/90-agents.sit.ts')));
    assert.equal(check({ src, dest, synced: SYNCED }).clean, true);
  });

  it('reports a local edit to a synced file as drift, against Sand Bench and the manifest', () => {
    sync({ src, dest, synced: SYNCED });
    put(dest, 'sit/cases/00-health.sit.ts', 'edited in engine\n');
    const vsSource = check({ src, dest, synced: SYNCED });
    assert.deepEqual(vsSource.changed, ['sit/cases/00-health.sit.ts']);
    const vsManifest = check({ src: null, dest, synced: SYNCED });
    assert.equal(vsManifest.against, 'manifest');
    assert.deepEqual(vsManifest.changed, ['sit/cases/00-health.sit.ts']);
  });

  it('reports new Sand Bench cases as missing until re-synced', () => {
    sync({ src, dest, synced: SYNCED });
    put(src, 'sit/cases/72-new.sit.ts', 'new\n');
    assert.deepEqual(check({ src, dest, synced: SYNCED }).added, ['sit/cases/72-new.sit.ts']);
    sync({ src, dest, synced: SYNCED });
    assert.equal(check({ src, dest, synced: SYNCED }).clean, true);
  });

  it('deletes files removed from Sand Bench but never engine-only files', () => {
    sync({ src, dest, synced: SYNCED });
    rmSync(path.join(src, 'sit/cases/71-e2e.sit.ts'));
    const r = sync({ src, dest, synced: SYNCED });
    assert.deepEqual(r.deleted, ['sit/cases/71-e2e.sit.ts']);
    assert.ok(!existsSync(path.join(dest, 'sit/cases/71-e2e.sit.ts')));
    assert.ok(existsSync(path.join(dest, 'sit/cases/90-agents.sit.ts')));
  });

  it('removes the obsolete pre-manifest Sand Bench screen suite and keeps engine-owned cases', () => {
    put(dest, 'sit/cases/71-selenium-screen-coverage.sit.ts', 'obsolete duplicate\n');
    const r = sync({ src, dest, synced: SYNCED });
    assert.ok(r.deleted.includes('sit/cases/71-selenium-screen-coverage.sit.ts'));
    assert.ok(!existsSync(path.join(dest, 'sit/cases/71-selenium-screen-coverage.sit.ts')));
    assert.ok(existsSync(path.join(dest, 'sit/cases/90-agents.sit.ts')));
  });

  it('reads a git ref, so uncommitted Sand Bench edits never leak in', () => {
    const git = (...args: string[]) => execFileSync('git', ['-C', src, ...args], { stdio: 'pipe' });
    git('init', '-q');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'seed');
    put(src, 'sit/cases/00-health.sit.ts', 'uncommitted edit\n');
    put(src, 'sit/cases/99-untracked.sit.ts', 'untracked\n');

    const source = gitSource(src, 'HEAD');
    const r = sync({ src: source, dest, synced: SYNCED });
    assert.equal(r.copied, 3);
    assert.equal(readFileSync(path.join(dest, 'sit/cases/00-health.sit.ts'), 'utf8'), 'health\n');
    assert.ok(!existsSync(path.join(dest, 'sit/cases/99-untracked.sit.ts')));
    const manifest = JSON.parse(readFileSync(path.join(dest, 'sit/SYNCED-FROM-SANDBENCH.json'), 'utf8'));
    assert.equal(manifest.sourceCommit, source.commit);
    assert.equal(check({ src: source, dest, synced: SYNCED }).clean, true);
  });

  it('ignores CRLF vs LF differences', () => {
    assert.equal(hashContent(Buffer.from('a\r\nb\r\n')), hashContent(Buffer.from('a\nb\n')));
  });

  afterEach(() => {
    if (src) rmSync(src, { recursive: true, force: true });
    if (dest) rmSync(dest, { recursive: true, force: true });
  });
});
