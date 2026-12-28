import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MIN_AGE_MS,
  SWEEP_EVERY_MS,
  maybeSweepAfterCase,
  nameCarriesCreationTime,
  pickLeftovers,
  resetSweepSchedule,
  sweepSandBenchUsers,
  type SandBenchUser,
} from '../apps/worker/src/sandbench-user-sweep.js';

const NOW = Date.parse('2026-12-23T08:00:00Z');
const made = NOW - MIN_AGE_MS - 60_000; // old enough to sweep
const b36 = (t: number) => t.toString(36);
const user = (username: string, extra: Partial<SandBenchUser> = {}): SandBenchUser => ({
  id: 'id-' + username, username, status: 'active', roles: [], createdAt: new Date(made).toISOString(), etag: 'e-' + username, ...extra,
});

test('a name the cases generate carries its creation time; a person or seeded account does not', () => {
  assert.ok(nameCarriesCreationTime(`pwdpolicy-sit-${made}-1234`, made), 'decimal ms stamp');
  assert.ok(nameCarriesCreationTime(`sec-f7-sit-${made}-55-b`, made), 'decimal stamp with a suffix');
  assert.ok(nameCarriesCreationTime(`sit${b36(made)}q6f.ord`, made), 'uniqueName base-36 stamp');
  assert.ok(nameCarriesCreationTime(`pt-pt${b36(made)}ab`, made), 'pentest marker');
  assert.ok(nameCarriesCreationTime(`sitauth${b36(made)}3ab12`, made), 'authenticator fixture tag');
  for (const n of ['reviewer', 'analyst', 'operator', 'jonathan.smith', 'te-oldpw-7dcc0e', 'k2500539a5a.member']) {
    assert.equal(nameCarriesCreationTime(n, made), false, n);
  }
  assert.equal(nameCarriesCreationTime(`sit${b36(made - 10 * 24 * 3600_000)}abc`, made), false, 'a stamp far from the creation time is not the creation time');
});

test('only old, role-less, active throwaway users are picked; kept accounts never are', () => {
  const stamp = b36(made);
  const users = [
    user(`pwdpolicy-sit-${made}-1`),
    user(`myaccount-sit-${made}-2`),
    user(`sit${stamp}xyz.sus`, { status: 'suspended' }),
    user(`sit${stamp}abc.adm`, { roles: [{ name: 'Admin' }] }),
    user(`sit${stamp}new`, { createdAt: new Date(NOW - 60_000).toISOString() }),
    user(`sit.load001.${stamp}df29.u0`),
    user(`te-worker-user-${made}`),
    user(`gpw-admin-${made}`),
    user(`owner-${stamp}`),
    user(`app-assist-${made}`),
    user(`x${stamp}`, { builtin: true }),
    user('reviewer'),
  ];
  assert.deepEqual(pickLeftovers(users, NOW).map((u) => u.username), [`pwdpolicy-sit-${made}-1`, `myaccount-sit-${made}-2`]);
});

/** A Sand Bench that records calls and answers the admin routes. */
function bench(users: SandBenchUser[], opts: { failDeletes?: boolean; loginStatus?: number } = {}) {
  const calls: string[] = [];
  const fetchImpl = async (url: string, init: any = {}) => {
    const route = url.replace(/^.*\/api\/v1\//, '');
    calls.push(`${init.method || 'GET'} ${route}${init.headers?.['if-match'] ? ' if-match=' + init.headers['if-match'] : ''}`);
    const reply = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body });
    if (route === 'session/login') return opts.loginStatus ? reply(opts.loginStatus) : reply(200, { token: 't' });
    if (route === 'session/logout') return reply(204);
    if (route === 'admin/tenants') return reply(200, { data: [{ id: 'tenant_other', slug: 'other' }, { id: 'tenant_default', slug: 'default' }] });
    if (route === 'admin/tenants/tenant_default/users') return reply(200, { data: users });
    if (route === 'admin/tenants/tenant_default/user-limit') return reply(200, { used: 220, maxUsers: 400 });
    if (init.method === 'DELETE') return opts.failDeletes ? reply(409) : reply(204);
    return reply(404);
  };
  return { calls, fetchImpl };
}

test('the sweep deactivates the leftovers of the named tenant with their etag and signs out', async () => {
  const b = bench([user(`pwdpolicy-sit-${made}-1`), user('reviewer')]);
  const r = await sweepSandBenchUsers({ api: 'http://sb:28787/', username: 'gpw-admin-3', password: 'x', tenant: 'default', now: NOW, fetchImpl: b.fetchImpl });
  assert.deepEqual(r, { tenant: 'tenant_default', candidates: 1, deactivated: 1, failed: 0, used: 220, max: 400 });
  assert.ok(b.calls.includes(`DELETE admin/tenants/tenant_default/users/id-pwdpolicy-sit-${made}-1 if-match=e-pwdpolicy-sit-${made}-1`));
  assert.equal(b.calls.filter((c) => c.startsWith('DELETE')).length, 1);
  assert.equal(b.calls.at(-1), 'POST session/logout');
});

test('the sweep stops after three refused deactivations in a row', async () => {
  const b = bench(Array.from({ length: 6 }, (_, i) => user(`pwdpolicy-sit-${made}-${i}`)), { failDeletes: true });
  const r = await sweepSandBenchUsers({ api: 'http://sb', username: 'a', password: 'b', now: NOW, fetchImpl: b.fetchImpl });
  assert.equal(r.failed, 3);
  assert.equal(r.deactivated, 0);
  assert.equal(b.calls.filter((c) => c.startsWith('DELETE')).length, 3);
});

test('after a case, the sweep runs only on the swept environment, once per window, and never throws', async () => {
  const vars = { api: 'http://sb', admin_username: 'gpw-admin-1', admin_password: 'p', tenant: 'default' };
  const lines: string[] = [];
  const b = bench([user(`pwdpolicy-sit-${made}-1`)]);
  const opts = { now: NOW, random: () => 0, fetchImpl: b.fetchImpl, log: (l: string) => lines.push(l) };
  resetSweepSchedule();
  assert.equal(maybeSweepAfterCase('sand-bench-staging', vars, opts), null, 'another environment is not swept');
  assert.equal(maybeSweepAfterCase('sand-bench-local', { api: 'http://sb' }, opts), null, 'no administrator: nothing to sweep with');
  const first = await maybeSweepAfterCase('sand-bench-local', vars, opts);
  assert.equal(first?.deactivated, 1);
  assert.equal(maybeSweepAfterCase('sand-bench-local', vars, { ...opts, now: NOW + SWEEP_EVERY_MS - 1 }), null, 'not again inside the window');
  assert.match(lines[0]!, /deactivated 1 of 1 leftover test user\(s\); tenant tenant_default now uses 220 of 400/);
  assert.doesNotMatch(lines.join('\n'), /\bp\b.*password|gpw-admin-1/, 'the log carries no credentials');

  const refused = bench([], { loginStatus: 429 });
  const later = await maybeSweepAfterCase('sand-bench-local', vars, { ...opts, now: NOW + SWEEP_EVERY_MS, fetchImpl: refused.fetchImpl });
  assert.equal(later, null);
  assert.match(lines.at(-1)!, /skipped \(session\/login answered HTTP 429\)/);

  process.env.SANDBENCH_USER_SWEEP = 'off';
  try {
    resetSweepSchedule();
    assert.equal(maybeSweepAfterCase('sand-bench-local', vars, opts), null, 'the off switch stops it');
  } finally {
    delete process.env.SANDBENCH_USER_SWEEP;
  }
});

test("the next case waits for a sweep to finish, because its sign-out ends the shared administrator's sessions", () => {
  const worker = readFileSync('apps/worker/src/worker.ts', 'utf8');
  assert.doesNotMatch(worker, /void maybeSweepAfterCase/, 'the sweep is no longer left running in the background');
  // One wait before each way a case starts: an endurance pass, a grouped SIT file, a single case.
  assert.equal(worker.match(/await sweep;\r?\n\s*(if \(!await checkContext\(\)\)|const started)/g)?.length, 3);
});
