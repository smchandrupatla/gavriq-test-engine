/**
 * S-H1 (GSFSE-1740): GPW workers run application sfs only through its server-owned profile (config/gpw.json). The
 * profile reads SFS through the read-only /gpw/sfs mounts of compose.yaml, its governing documents are pinned
 * (config/gpw-authorities.json), and no mount reaches the integration stack's .env.local.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authorize } from '../apps/api/src/gpw-context.ts';

const profile = JSON.parse(readFileSync('config/gpw.json', 'utf8')).sfs;
const pins = JSON.parse(readFileSync('config/gpw-authorities.json', 'utf8')).sfs;
const mounts = [...readFileSync('compose.yaml', 'utf8').matchAll(/^\s*- \$\{GPW_SFS_ROOT:-[^}]+\}\/(\S+):\/gpw\/sfs\/(\S+):ro\s*$/gm)].map((m) => {
  assert.equal(m[1], m[2], 'a mount lands at the same path under /gpw/sfs');
  return m[1]!;
});
const covered = (path: string) => mounts.some((m) => path === m || path.startsWith(m + '/'));
// The local SFS checkout the default mount points at, when this machine has it.
const SFS_CHECKOUT = process.env.GPW_SFS_ROOT || join(process.cwd(), '..', '..', 'gavriqlabsglobal', 'gavriq-sfs-enterprise');

describe('sfs GPW profile', () => {
  it('reads SFS from the container mount and pins every governing document', () => {
    assert.ok(profile, 'no sfs profile');
    assert.equal(profile.root, '/gpw/sfs');
    for (const kind of Object.keys(profile.documents).filter((k) => !['business', 'features'].includes(k))) {
      assert.match(pins?.[kind] || '', /^[a-f0-9]{64}$/, `no pin for ${kind}`);
    }
    assert.ok(profile.actions.includes('run'));
  });

  it('every document, code file and discovery folder is mounted, and nothing reaches .env.local', () => {
    const paths = [...Object.values(profile.documents) as string[], ...profile.code, ...profile.discover];
    for (const p of paths) assert.ok(covered(p), `${p} is not mounted into /gpw/sfs`);
    assert.ok(!covered('infra/integration/sandbench/.env.local'), '.env.local would be mounted');
    assert.ok(!mounts.some((m) => m === '.' || m === '.git' || m.startsWith('.git/')));
  });

  it('authorizes a run against the real SFS documents when the checkout is on this machine', { skip: !existsSync(join(SFS_CHECKOUT, 'README.md')) && 'no SFS checkout' }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gpw-sfs-'));
    const old = process.env.GPW_PROFILE_FILE;
    try {
      // A copy of the profile rooted at the checkout, carrying the committed pins, as the container sees it at /gpw/sfs.
      writeFileSync(join(dir, 'profiles.json'), JSON.stringify({ sfs: { ...profile, root: SFS_CHECKOUT, authority_sha256: pins } }));
      process.env.GPW_PROFILE_FILE = join(dir, 'profiles.json');
      const d = await authorize('sfs', 'run');
      assert.ok(d.ok, d.ok ? '' : d.error);
    } finally {
      if (old) process.env.GPW_PROFILE_FILE = old; else delete process.env.GPW_PROFILE_FILE;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
