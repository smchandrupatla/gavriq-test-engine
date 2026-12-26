/**
 * S-H1 (GSFSE-1740): registering SFS through the engine API writes the rows the database seed writes, in dependency
 * order, and never touches a row that is already there.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildRegistration, register } from '../scripts/sfs-register.mts';
import { SFS_ALL_CASES, SFS_ALL_SUITES } from '../apps/api/src/catalog/sfs-app-cases.ts';

function fakeEngine(existing: Record<string, string[]>) {
  const posts: Array<{ path: string; key: string }> = [];
  const http = async (url: string, init?: { method?: string; body?: string }) => {
    const path = new URL(url).pathname;
    if (init?.method === 'POST') {
      posts.push({ path, key: JSON.parse(init.body!).key });
      return { status: 201, ok: true, json: async () => ({}) };
    }
    return { status: 200, ok: true, json: async () => ({ data: (existing[path] || []).map((key) => ({ key })) }) };
  };
  return { http, posts };
}

describe('sfs registration', () => {
  it('builds one body per catalogue row, with the seed\'s ownership and the runner fields', () => {
    const reg = buildRegistration();
    assert.equal(reg.cases.length, SFS_ALL_CASES.length);
    assert.equal(reg.suites.length, SFS_ALL_SUITES.length);
    assert.deepEqual(reg.environments.map((e) => e.key), ['sfs-local', 'sfs-sbe-preprod', 'sfs-sandbox']);
    for (const c of reg.cases) {
      assert.equal(c.created_by, 'realistic-catalog');
      assert.equal(c.lifecycle, 'active');
      assert.ok(Array.isArray(c.steps) && (c.steps as unknown[]).length, `${c.key} has steps`);
    }
    assert.equal(reg.suites.reduce((n, s) => n + (s.case_ids as string[]).length, 0), SFS_ALL_CASES.length);
    const sandbox = reg.environments.find((e) => e.key === 'sfs-sandbox')!;
    assert.equal((sandbox.safety_policy as Record<string, string>).write_api, 'allowed');
    const local = reg.environments.find((e) => e.key === 'sfs-local')!;
    assert.equal((local.safety_policy as Record<string, string>).write_api, 'prohibited');
    assert.equal(((local.config as any).vars as Record<string, string>).sandbox_api, undefined);
  });

  it('adds only what is missing, application first and suites last', async () => {
    const reg = buildRegistration();
    const { http, posts } = fakeEngine({
      '/api/v1/applications': ['sand-bench'],
      '/api/v1/environments': ['sfs-local'],
      '/api/v1/test-cases': [reg.cases[0]!.key as string],
    });
    const added = await register('http://engine.test/', reg, http);
    assert.deepEqual(added, { application: 1, environments: 2, cases: reg.cases.length - 1, suites: reg.suites.length, memberships: 0 });
    assert.equal(posts[0]!.path, '/api/v1/applications');
    assert.equal(posts.at(-1)!.path, '/api/v1/test-suites');
    assert.ok(!posts.some((p) => p.key === 'sfs-local' || p.key === reg.cases[0]!.key));
  });

  it('retries a dropped connection', async () => {
    const { http, posts } = fakeEngine({ '/api/v1/applications': ['sfs'], '/api/v1/environments': ['sfs-local', 'sfs-sbe-preprod', 'sfs-sandbox'] });
    let dropped = 0;
    const flaky = async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'POST' && !dropped++) throw new TypeError('fetch failed');
      return http(url, init);
    };
    const reg = buildRegistration();
    const added = await register('http://engine.test', { ...reg, cases: reg.cases.slice(0, 2), suites: [] }, flaky);
    assert.equal(added.cases, 2);
    assert.equal(posts.length, 2);
  });

  it('sets the membership of a suite that lacks newer cases', async () => {
    const reg = buildRegistration();
    const s0 = reg.suites[0]!;
    const puts: string[] = [];
    const http = async (url: string, init?: { method?: string; body?: string }) => {
      const path = new URL(url).pathname;
      if (init?.method === 'PUT') { puts.push(path); return { status: 200, ok: true, json: async () => ({}) }; }
      const data = path === '/api/v1/applications' ? [{ key: 'sfs' }]
        : path === '/api/v1/environments' ? reg.environments.map((e) => ({ key: e.key }))
        : path === '/api/v1/test-cases' ? reg.cases.map((c) => ({ key: c.key }))
        : reg.suites.map((s) => ({ key: s.key, id: 'id-' + s.key, case_ids: s === s0 ? [] : (s.case_ids as string[]) }));
      return { status: 200, ok: true, json: async () => ({ data }) };
    };
    const added = await register('http://engine.test', reg, http);
    assert.equal(added.memberships, 1);
    assert.deepEqual(puts, ['/api/v1/test-suites/id-' + s0.key]);
  });

  it('a dry run posts nothing', async () => {
    const { http, posts } = fakeEngine({});
    await register('http://engine.test', buildRegistration(), http, true);
    assert.equal(posts.length, 0);
  });
});
