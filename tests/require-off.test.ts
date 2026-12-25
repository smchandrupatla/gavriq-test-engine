import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ATTEMPTS, DEFAULT_STANDING_CODE, backoffMs, restoreRequireOff, type Answer, type RequireOffDeps } from '../sit/lib/requireOff.ts';

function fake(opts: { patches: Answer[]; signIns?: Array<(code?: string) => Answer>; cached?: string | null }) {
  const calls: string[] = [];
  const slept: number[] = [];
  let dropped = 0;
  const deps: RequireOffDeps = {
    patchOff: async (token) => { calls.push(`patch:${token}`); return opts.patches.shift() ?? { status: 500 }; },
    signInAdmin: async (code) => { calls.push(code === undefined ? 'signin' : `signin+${code}`); const next = opts.signIns?.shift(); return next ? next(code) : { status: 500 }; },
    cachedToken: async () => (opts.cached === undefined ? 'cached' : opts.cached),
    dropCachedToken: () => { dropped += 1; },
    sleep: async (ms) => { slept.push(ms); },
  };
  return { deps, calls, slept, dropped: () => dropped };
}

test('the cached administrator session puts the switch Off at the first try', async () => {
  const f = fake({ patches: [{ status: 200 }] });
  await restoreRequireOff(f.deps);
  assert.deepEqual(f.calls, ['patch:cached']);
  assert.deepEqual(f.slept, []);
});

test('a refused session signs in again, answering the second step with the standing code when the switch is On', async () => {
  const f = fake({
    patches: [{ status: 401 }, { status: 200 }],
    signIns: [() => ({ status: 200, json: { mfa: { status: 'enrolment_required' } } }), () => ({ status: 200, json: { token: 'fresh' } })],
  });
  await restoreRequireOff(f.deps);
  assert.deepEqual(f.calls, ['patch:cached', 'signin', `signin+${DEFAULT_STANDING_CODE}`, 'patch:fresh']);
  assert.equal(f.dropped(), 1);
});

test('a 429 waits as long as Sand Bench asked before trying again', async () => {
  const f = fake({ patches: [{ status: 429, retryAfterSeconds: 7 }, { status: 200 }] });
  await restoreRequireOff(f.deps);
  assert.deepEqual(f.slept, [7000]);
});

test('when it cannot be put back, the error says so and names every refusal', async () => {
  const f = fake({ patches: Array.from({ length: ATTEMPTS }, () => ({ status: 503 })) });
  await assert.rejects(restoreRequireOff(f.deps), (e: Error) => /could not be put back to Off after 6 tries/.test(e.message) && (e.message.match(/answered 503/g) || []).length === ATTEMPTS && /workers included/.test(e.message));
  assert.equal(f.slept.length, ATTEMPTS - 1);
});

test('the wait doubles from one second and a long Retry-After is capped at 30 seconds', () => {
  assert.deepEqual([0, 1, 2, 3].map((n) => backoffMs(n)), [1000, 2000, 4000, 8000]);
  assert.equal(backoffMs(0, 600), 30000);
});
