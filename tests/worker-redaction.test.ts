import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { redact, redactText, secretValues } from '../apps/worker/src/evidence.ts';

test('pool and worker passwords are secrets; passed, passes, pass_rate and bypass are not', () => {
  const vars = {
    pool_pass_3: 'pool-secret-3', worker_pass: 'worker-secret', worker_adminpass: 'admin-secret', admin_password: 'admin-pw-1',
    passed: 'yes-it-passed', passes: '10-passes', pass_rate: '99.5-pct', pass: 'just-a-label', allowPortalBypass: 'enabled',
  };
  assert.deepEqual(secretValues(vars).sort(), ['admin-pw-1', 'admin-secret', 'pool-secret-3', 'worker-secret']);
  assert.deepEqual(redact({ passed: true, passes: 3, pass: 2, fail: 1, pass_rate: 98 }), { passed: true, passes: 3, pass: 2, fail: 1, pass_rate: 98 });
});

test('a failing step message that quotes a token or a filled-in password is masked', () => {
  const msg = 'expected status 200 got 201: {"token":"eyJhbGciOiJIUzI1NiJ9.abc","id":"u-1"}; missing expected fragment for pw-of-worker';
  const out = redactText(msg, secretValues({ worker_pass: 'pw-of-worker' }));
  assert.equal(out, 'expected status 200 got 201: {"token":"[REDACTED]","id":"u-1"}; missing expected fragment for [REDACTED]');
  assert.equal(redactText('cut short: {"access_token": "eyJhbGciOiJIUzI1'), 'cut short: {"access_token": "[REDACTED]');
});

test('the worker masks the message and every remark of a result before it is stored', () => {
  const worker = readFileSync('apps/worker/src/worker.ts', 'utf8');
  assert.match(worker, /message: redactText\(result\.message, secrets\)/);
  assert.match(worker, /\]\.map\(\(r\) => redactText\(String\(r\), secrets\)\)/);
});
