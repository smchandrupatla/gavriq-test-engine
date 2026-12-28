import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { environmentBaseUrl, environmentType, readManifests, registerTarget, registerTargets, validateManifest } from '../apps/api/src/targets.ts';

const good = { key: 'demo-app', name: 'Demo', environments: [{ name: 'local', base_url: 'http://localhost:3000' }] };

function dirWith(files: Record<string, unknown>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'targets-'));
  for (const [key, manifest] of Object.entries(files)) {
    mkdirSync(path.join(dir, key));
    writeFileSync(path.join(dir, key, 'target.json'), JSON.stringify(manifest));
  }
  return dir;
}

describe('target manifests', () => {
  it('accepts a minimal manifest', () => assert.deepEqual(validateManifest(good), []));

  it('rejects bad key, missing environments and bad urls', () => {
    assert.ok(validateManifest({ ...good, key: 'Bad Key' }).length > 0);
    assert.ok(validateManifest({ ...good, environments: [] }).length > 0);
    assert.ok(validateManifest({ ...good, environments: [{ name: 'x', base_url: 'ftp://h' }] }).length > 0);
    assert.ok(validateManifest({ ...good, environments: [{ name: 'x', base_url: 'http://h', type: 'moon' }] }).length > 0);
  });

  it('derives environment type from the url unless given', () => {
    assert.equal(environmentType({ base_url: 'http://127.0.0.1:1' }), 'localhost');
    assert.equal(environmentType({ base_url: 'https://x.example.com' }), 'remote');
    assert.equal(environmentType({ base_url: 'https://x.example.com', type: 'staging' }), 'staging');
  });

  it('requires the key to equal its directory name', () => {
    assert.throws(() => readManifests(dirWith({ other: good })), /must equal its directory name/);
  });

  it('missing targets directory registers nothing', async () => {
    assert.deepEqual(await registerTargets(async () => ({}), path.join(tmpdir(), 'no-such-dir-xyz')), []);
  });

  it('registers one application and one environment per manifest environment, namespaced by key', async () => {
    const calls: { text: string; params: unknown[] }[] = [];
    const m = { ...good, environments: [{ name: 'local', base_url: 'http://localhost:3000' }, { name: 'prod', base_url: 'https://app.example.com', type: 'production' }] };
    await registerTarget(m, async (text, params = []) => { calls.push({ text, params }); return {}; });
    assert.equal(calls.length, 3);
    assert.equal(calls[0]!.params[0], 'demo-app');
    assert.deepEqual(calls.slice(1).map((c) => c.params[0]), ['demo-app-local', 'demo-app-prod']);
    assert.equal(calls[2]!.params[2], 'production');
    assert.ok(calls.every((c) => /ON CONFLICT/.test(c.text)), 'idempotent upserts');
    assert.match(calls[1]!.text, /config\s*=\s*environments\.config\s*\|\|\s*EXCLUDED\.config/);
  });

  it('GSFSE-2133 registers a new environment with its manifest safety policy and leaves an existing one\'s alone', async () => {
    const calls: { text: string; params: unknown[] }[] = [];
    const sfs = readManifests('targets').find((x) => x.key === 'gavriq-sfs-enterprise')!;
    await registerTarget(sfs, async (text, params = []) => { calls.push({ text, params }); return {}; });
    const envs = calls.slice(1);
    assert.deepEqual(envs.map((c) => c.params[0]), ['gavriq-sfs-enterprise-local', 'gavriq-sfs-enterprise-integration']);
    for (const c of envs) {
      assert.match(c.text, /INSERT INTO environments \([^)]*safety_policy\)/);
      assert.equal(JSON.parse(String(c.params[5])).write_api, 'prohibited', String(c.params[0]));
      assert.doesNotMatch(c.text.split('ON CONFLICT')[1]!, /safety_policy/);
    }
    assert.deepEqual(validateManifest({ ...good, environments: [{ name: 'local', base_url: 'http://localhost:3000', safety_policy: { write_api: 'maybe' } }] }),
      ['environments[0].safety_policy values must be allowed, approval_required or prohibited']);
  });

  it('preserves environment configuration when registering an existing target', { skip: !process.env.TEST_TARGETS_DATABASE_URL }, async () => {
    const client = new pg.Client({ connectionString: process.env.TEST_TARGETS_DATABASE_URL });
    await client.connect();
    try {
      await client.query('CREATE TEMP TABLE applications (key text PRIMARY KEY, name text, description text, status text, metadata jsonb, updated_at timestamptz)');
      await client.query("CREATE TYPE pg_temp.environment_type AS ENUM ('localhost', 'remote', 'staging')");
      await client.query('CREATE TEMP TABLE environments (key text PRIMARY KEY, name text, env_type pg_temp.environment_type, base_url text, config jsonb, safety_policy jsonb, updated_at timestamptz)');
      await client.query('SET search_path TO pg_temp, public');
      const query = (text: string, params?: unknown[]) => client.query(text, params);
      await registerTarget(good, query);
      const originalConfig = {
        application_key: 'old-key',
        applications: ['demo-app'],
        vars: { api: 'http://example.test:8787', web: 'http://example.test:8080', custom: 'kept' },
        secret_env: { password: 'DEMO_PASSWORD' },
        deployment: { region: 'test' },
      };
      await client.query('UPDATE environments SET config = $1::jsonb WHERE key = $2', [JSON.stringify(originalConfig), 'demo-app-local']);
      const changed = { ...good, environments: [{ name: 'local', base_url: 'https://updated.example.test', type: 'staging' }] };
      await registerTarget(changed, query);
      await registerTarget(changed, query);
      const { rows } = await client.query('SELECT config, base_url, env_type FROM environments WHERE key = $1', ['demo-app-local']);
      assert.deepEqual(rows[0].config, { ...originalConfig, application_key: 'demo-app' });
      assert.equal(rows[0].base_url, 'https://updated.example.test');
      assert.equal(rows[0].env_type, 'staging');
    } finally {
      await client.end();
    }
  });

  it('the committed sand-bench manifest is valid and registers', async () => {
    const keys = await registerTargets(async () => ({}), 'targets');
    assert.ok(keys.includes('sand-bench'));
  });

  it('a moved local port is taken from base_url_env; without it the manifest address stands', () => {
    const env = { base_url: 'http://host.docker.internal:8080', base_url_env: 'SB_LOCAL_WEB_URL' };
    assert.equal(environmentBaseUrl(env, { SB_LOCAL_WEB_URL: 'http://127.0.0.1:28080/' }), 'http://127.0.0.1:28080');
    assert.equal(environmentBaseUrl(env, {}), 'http://host.docker.internal:8080');
    assert.equal(environmentBaseUrl(env, { SB_LOCAL_WEB_URL: 'not a url' }), 'http://host.docker.internal:8080');
    assert.equal(environmentBaseUrl({ base_url: 'https://x.example.com' }, { SB_LOCAL_WEB_URL: 'http://127.0.0.1:1' }), 'https://x.example.com');
  });

  it('the sand-bench local environment follows SB_LOCAL_WEB_URL', () => {
    const local = readManifests('targets').find((m) => m.key === 'sand-bench')!.environments.find((e) => e.name === 'local')!;
    assert.equal(local.base_url_env, 'SB_LOCAL_WEB_URL');
  });
});
