import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIdentityGate, parseIdentity, verifySignIn } from '../apps/worker/src/identity-gate.js';

const account = { worker: 'worker-abc', lane: 7, operator: 'te-worker-user-7', password: 'op-secret-1', admin: 'gpw-admin-7', adminPassword: 'ad-secret-2' };
const file = JSON.stringify(account);

/** A Sand Bench that signs in the accounts it is given and records every call. */
function bench(accept: Record<string, string>, extra: Partial<Record<string, any>> = {}) {
  const calls: string[] = [];
  const fetchImpl = async (url: string, init: any) => {
    calls.push(url.replace(/^.*\/api\/v1\//, '') + (init.body && url.endsWith('login') ? ':' + JSON.parse(init.body).username : ''));
    if (url.endsWith('/login')) {
      const b = JSON.parse(init.body);
      if (extra.down) throw new Error('refused');
      return accept[b.username] === b.password ? { status: 200, json: async () => ({ token: 't-' + b.username, mustChangePassword: extra.mustChange === b.username }) } : { status: 401, json: async () => ({}) };
    }
    return { status: 200, json: async () => ({}) };
  };
  return { fetchImpl, calls };
}

test('a missing, broken or foreign identity file is refused with a plain reason', () => {
  assert.deepEqual(parseIdentity(null, 'worker-abc'), { ok: false, reason: 'the worker identity file is missing' });
  assert.match((parseIdentity('{nope', 'worker-abc') as any).reason, /not valid/);
  assert.match((parseIdentity(file, 'worker-other') as any).reason, /does not belong to this worker/);
  assert.match((parseIdentity(JSON.stringify({ ...account, admin: 'gpw-admin-8' }), 'worker-abc') as any).reason, /does not belong/);
  assert.match((parseIdentity(JSON.stringify({ ...account, adminPassword: account.password }), 'worker-abc') as any).reason, /does not belong/);
  assert.equal(parseIdentity(file, 'worker-abc').ok, true);
});

test('both accounts must sign in, each is signed out again, and a rejection names the account but never a password', async () => {
  const good = bench({ 'te-worker-user-7': 'op-secret-1', 'gpw-admin-7': 'ad-secret-2' });
  assert.equal(await verifySignIn(good.fetchImpl as any, 'http://sb', account), null);
  assert.deepEqual(good.calls, ['session/login:te-worker-user-7', 'session/logout', 'session/login:gpw-admin-7', 'session/logout']);
  const badAdmin = bench({ 'te-worker-user-7': 'op-secret-1' });
  const reason = await verifySignIn(badAdmin.fetchImpl as any, 'http://sb', account);
  assert.match(reason!, /administrator account could not sign in \(HTTP 401\)/);
  assert.ok(!/secret/.test(reason!));
  const flagged = bench({ 'te-worker-user-7': 'op-secret-1', 'gpw-admin-7': 'ad-secret-2' }, { mustChange: 'gpw-admin-7' });
  assert.match((await verifySignIn(flagged.fetchImpl as any, 'http://sb', account))!, /must change its password/);
  const down = bench({}, { down: true });
  assert.match((await verifySignIn(down.fetchImpl as any, 'http://sb', account))!, /could not reach Sand Bench/);
});

test('the gate lets work through only after a good check, reuses it, and rechecks a failure soon', async () => {
  let t = 0, present: string | null = null;
  const b = bench({ 'te-worker-user-7': 'op-secret-1', 'gpw-admin-7': 'ad-secret-2' });
  const gate = createIdentityGate({ workerId: 'worker-abc', readIdentity: () => present, signInBase: async () => 'http://sb', fetchImpl: b.fetchImpl as any, now: () => t });
  assert.equal((await gate.check()).ok, false);
  t += 5_000;
  assert.equal((await gate.check()).ok, false, 'a failure is not rechecked inside 30 s');
  present = file; t += 31_000;
  assert.equal((await gate.check()).ok, true, 'the file appeared and both sign-ins work');
  const logins = b.calls.length;
  t += 60_000;
  assert.equal((await gate.check()).ok, true);
  assert.equal(b.calls.length, logins, 'a verified identity is trusted for 10 minutes without signing in again');
  t += 10 * 60_000;
  await gate.check();
  assert.ok(b.calls.length > logins, 'and checked again after that');
});

test('no answer from Sand Bench means no work, not a crash', async () => {
  const gate = createIdentityGate({ workerId: 'worker-abc', readIdentity: () => file, signInBase: async () => { throw new Error('no environment'); }, fetchImpl: bench({}).fetchImpl as any });
  const r = await gate.check();
  assert.equal(r.ok, false);
  assert.match((r as any).reason, /could not find where Sand Bench answers sign-ins/);
});
