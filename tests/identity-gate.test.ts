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
  const gate = createIdentityGate({ workerId: 'worker-abc', readIdentity: () => present, signInBase: async () => 'http://sb', fetchImpl: b.fetchImpl as any, now: () => t, random: () => 0.5 });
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

test('a worker that was verified keeps working through a Sand Bench that is too busy to answer, but a rejected account stops it', async () => {
  let t = 0, down = false, wrong = false;
  const good = bench({ 'te-worker-user-7': 'op-secret-1', 'gpw-admin-7': 'ad-secret-2' });
  const fetchImpl = async (url: string, init: any) => {
    if (down) throw new Error('timed out');
    if (wrong && url.endsWith('/login')) return { status: 401, json: async () => ({}) };
    return good.fetchImpl(url, init);
  };
  const gate = createIdentityGate({ workerId: 'worker-abc', readIdentity: () => file, signInBase: async () => 'http://sb', fetchImpl: fetchImpl as any, now: () => t, random: () => 0.5 });
  assert.equal((await gate.check()).ok, true);
  down = true; t += 11 * 60_000;
  assert.equal((await gate.check()).ok, true, 'Sand Bench did not answer; the earlier verdict stands');
  down = false; wrong = true; t += 5 * 60_000;
  const r = await gate.check();
  assert.equal(r.ok, false, 'a sign-in that is answered and refused stops work');
  assert.match((r as any).reason, /HTTP 401/);
});

test('repeated failures back off and every wait is spread, so forty workers never retry in step', async () => {
  let t = 0;
  const calls: number[] = [];
  const fetchImpl = async () => { calls.push(t); throw new Error('timed out'); };
  const gate = createIdentityGate({ workerId: 'worker-abc', readIdentity: () => file, signInBase: async () => 'http://sb', fetchImpl: fetchImpl as any, now: () => t, random: () => 0.5 });
  for (let i = 0; i < 400; i++) { await gate.check(); t += 1_000; }
  assert.ok(calls.length >= 3 && calls.length < 12, 'about 30 s, 60 s, 120 s, 240 s, then every 5 minutes, not every 30 s: ' + calls.length);
  const waits = calls.slice(1).map((c, i) => c - calls[i]!);
  assert.ok(waits[1]! > waits[0]! && waits[2]! > waits[1]!, 'each wait is longer than the last: ' + waits.join(','));
  // Two workers that fail at the same moment do not retry at the same moment.
  const callsWith = async (r: number) => {
    let now = 0; const at: number[] = [];
    const g = createIdentityGate({ workerId: 'worker-abc', readIdentity: () => file, signInBase: async () => 'http://sb', fetchImpl: (async () => { at.push(now); throw new Error('timed out'); }) as any, now: () => now, random: () => r });
    for (now = 0; now < 100_000; now += 1_000) await g.check();
    return at;
  };
  assert.deepEqual(await callsWith(0), [0, 24_000, 72_000]);
  assert.deepEqual(await callsWith(1), [0, 36_000]);
});

test('a starting worker waits a random moment before its first sign-in', async () => {
  const slept: number[] = [];
  const gate = createIdentityGate({ workerId: 'worker-abc', readIdentity: () => file, signInBase: async () => 'http://sb', fetchImpl: bench({ 'te-worker-user-7': 'op-secret-1', 'gpw-admin-7': 'ad-secret-2' }).fetchImpl as any, startJitterMs: 20_000, random: () => 0.25, sleep: async (ms) => { slept.push(ms); } });
  await gate.check();
  assert.deepEqual(slept, [5_000]);
});
