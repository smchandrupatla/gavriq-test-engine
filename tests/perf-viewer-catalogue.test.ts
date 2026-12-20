import { createServer } from 'node:http';
import { once } from 'node:events';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { SANDBENCH_CASES } from '../apps/api/src/catalog/sandbench-cases.js';
import { runPerformance } from '../apps/worker/src/runners/performance.js';

test('DL-007359 uses the protected table reader without weakening the soak profile', () => {
  const soak = SANDBENCH_CASES.find(c => c.key === 'SB-END-DBVIEWER-TABLES-SOAK')!;
  const rules = soak.validationRules!;
  assert.equal(rules.viewer_catalogue, true);
  assert.equal(rules.url, '{{dbviewer}}/api/tables');
  assert.equal(rules.method, 'GET');
  assert.deepEqual([rules.requests, rules.concurrency, rules.sla], [150, 2, { p95_ms: 2000, error_rate_pct: 2 }]);
  assert.equal(rules.headers, undefined);
  assert.equal(rules.expect_status, undefined);
  assert.match(String(soak.preconditions), /viewer credential/);
});

test('DL-017461 only measures successful reads of the approved table catalogue', async t => {
  const tc = SANDBENCH_CASES.find(c => c.key === 'SB-PERF-DBVIEWER-TABLES')!;
  const rules = tc.validationRules!;
  assert.equal(rules.viewer_catalogue, true);
  assert.equal(rules.url, '{{dbviewer}}/api/tables');
  assert.deepEqual([rules.requests, rules.concurrency, rules.sla], [30, 5, { p95_ms: 1200, error_rate_pct: 2 }]);
  let mode = 'catalogue';
  let requests = 0;
  let redirected = false;
  const token = 'synthetic-viewer-credential';
  const server = createServer((req, res) => {
    requests++;
    if (req.url !== '/api/tables') redirected = true;
    if (req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(401, { 'www-authenticate': 'Basic realm="dbviewer"' });
      res.end();
    } else if (mode === 'redirect') {
      res.writeHead(302, { location: '/elsewhere' });
      res.end();
    } else {
      res.end(mode === 'catalogue' ? '{"data":[{"name":"synthetic-table"}]}' : '<html>Sign in</html>');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const origin = 'http://127.0.0.1:' + addr.port;
  const input = { baseUrl: origin, url: String(rules.url), vars: { dbviewer: origin },
    viewerCatalogue: { origin, token }, requests: 2, concurrency: 1 };
  const pass = await runPerformance(input);
  assert.equal(pass.status, 'passed');
  assert.deepEqual(pass.metrics.http_status_counts, { 200: 2 });
  assert.doesNotMatch(JSON.stringify(pass), /synthetic-viewer-credential|synthetic-table/);
  for (const value of ['', 'wrong-value']) {
    const denied = await runPerformance({ ...input, viewerCatalogue: { origin, token: value } });
    assert.equal(denied.classification, 'authentication_problem');
    assert.equal(denied.metrics.success, 0);
    assert.match(denied.remarks!.join(' '), value ? /rejected the supplied credential/ : /Configure SB_DBVIEWER_TOKEN/);
  }
  mode = 'redirect';
  assert.equal((await runPerformance(input)).status, 'failed');
  assert.equal(redirected, false);
  mode = 'html';
  assert.equal((await runPerformance(input)).metrics.success, 0);
  const before = requests;
  for (const change of [{ url: origin + '/other' }, { method: 'POST' }, { headers: { host: 'other' } },
    { vars: { dbviewer: origin.replace('127.0.0.1', 'localhost') } }, { expectStatus: 401 }]) {
    const refused = await runPerformance({ ...input, ...change });
    assert.equal(refused.status, 'error');
    assert.equal(refused.metrics.total_requests, 0);
  }
  assert.equal(requests, before);
});
