/**
 * Boot reseeds when the catalogue sources change: the fingerprint must be stable,
 * ignore Windows vs Unix line endings, and change when a case definition changes.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogSourceHash } from '../apps/api/src/boot-seed.js';

function catalogDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-hash-'));
  for (const [name, body] of Object.entries(files)) {
    const p = join(dir, name);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, body);
  }
  return dir;
}

describe('catalogue source fingerprint', () => {
  it('is the same for identical sources and ignores line endings', async () => {
    const a = catalogDir({ 'cases.ts': 'export const A = 1;\nexport const B = 2;\n', 'sub/more.json': '{"x":1}\n' });
    const b = catalogDir({ 'cases.ts': 'export const A = 1;\r\nexport const B = 2;\r\n', 'sub/more.json': '{"x":1}\r\n' });
    const ha = await catalogSourceHash(a);
    assert.match(ha ?? '', /^[0-9a-f]{64}$/);
    assert.equal(ha, await catalogSourceHash(a));
    assert.equal(ha, await catalogSourceHash(b));
  });

  it('changes when a case definition changes', async () => {
    const a = catalogDir({ 'cases.ts': "steps: [DELETE('/api/v1/test-cases/X')]\n" });
    const b = catalogDir({ 'cases.ts': "steps: [DELETE('/api/v1/test-cases/X/runs')]\n" });
    assert.notEqual(await catalogSourceHash(a), await catalogSourceHash(b));
  });

  it('answers null when the catalogue folder is missing', async () => {
    assert.equal(await catalogSourceHash(join(tmpdir(), 'no-such-catalog-dir-' + Date.now())), null);
  });
});
