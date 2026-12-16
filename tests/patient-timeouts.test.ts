// Proves the browser-case time floors (KAN-2770): they lengthen waits and change nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withPatientTimeouts, SIGN_IN_FLOOR_MS, STEP_FLOOR_MS, CASE_FLOOR_SECONDS } from '../apps/api/src/catalog/patient-timeouts.js';
import { SANDBENCH_ALL_CASES } from '../apps/api/src/catalog/sandbench-catalog.js';
import type { CaseDef } from '../apps/api/src/catalog/types.js';

const browser = {
  key: 'B', method: 'playwright', timeoutSeconds: 30,
  steps: [
    { action: 'sign_in', value: 'u', timeout_ms: 20000 },
    { action: 'wait_for', selector: '#a', timeout_ms: 5000 },
    { action: 'wait_for', selector: '#b', timeout_ms: 120000 },
    { action: 'click', selector: '#c' },
  ],
} as unknown as CaseDef;

test('browser steps get the floors and keep everything else', () => {
  const [c] = withPatientTimeouts([browser]) as any[];
  assert.deepEqual(c.steps.map((s: any) => s.timeout_ms), [SIGN_IN_FLOOR_MS, STEP_FLOOR_MS, 120000, undefined]);
  assert.deepEqual(c.steps.map(({ timeout_ms, ...rest }: any) => rest), (browser.steps as any[]).map(({ timeout_ms, ...rest }) => rest));
  assert.equal(c.timeoutSeconds, CASE_FLOOR_SECONDS);
});

test('other cases are untouched', () => {
  const http = { key: 'H', method: 'http', timeoutSeconds: 10, steps: [{ action: 'request', timeout_ms: 1000 }] } as unknown as CaseDef;
  assert.equal(withPatientTimeouts([http])[0], http);
});

test('the assembled Sand Bench catalogue has no browser sign-in under the floor', () => {
  const short = SANDBENCH_ALL_CASES.filter((c) => c.method === 'playwright')
    .flatMap((c) => ((c.steps ?? []) as any[]).filter((s) => s.action === 'sign_in' && !(s.timeout_ms >= SIGN_IN_FLOOR_MS)).map(() => c.key));
  assert.deepEqual(short, []);
});
