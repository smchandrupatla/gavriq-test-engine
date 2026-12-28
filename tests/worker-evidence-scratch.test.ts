import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.EVIDENCE_DIR = mkdtempSync(path.join(os.tmpdir(), 'gte-evidence-scratch-'));
const { EVIDENCE_DIR, publishEvidence, writeEvidence } = await import('../apps/worker/src/evidence.ts');

// The worker's local evidence copy is scratch: it is removed once the upload is done with, whether the engine took it or not.
test('a local evidence file is deleted after its upload, also when the engine refused it', async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  for (const status of [200, 400]) {
    globalThis.fetch = (async () => new Response(JSON.stringify(status === 200 ? { data: { storage_key: 'k', size_bytes: 1, sha256: 'x' } } : {}), { status })) as typeof fetch;
    const item = writeEvidence({ type: 'log', prefix: 'case', ext: 'txt', content: 'proof', contentType: 'text/plain' })!;
    const local = path.join(EVIDENCE_DIR, path.basename(item.storage_key));
    assert.ok(existsSync(local));
    const published = await publishEvidence([item], { api: 'http://engine', headers: {}, executionId: 'e-1' });
    assert.equal(published.length, status === 200 ? 1 : 0);
    assert.equal(existsSync(local), false, `the scratch copy is gone after an HTTP ${status}`);
  }
});
