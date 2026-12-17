import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { runPerformance } from '../apps/worker/src/runners/performance.ts';
import { recordedFailure } from '../apps/api/src/gpw-jobs.js';
import { review } from '../apps/worker/src/qa-analysis.js';

// A load case against a route that needs a signed-in caller signs in once, then sends the session on every request.
describe('performance runner sign-in', () => {
  let server: Server;
  let base = '';
  let logins = 0;
  let refused = 0;

  before(async () => {
    server = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.method === 'POST' && req.url === '/api/v1/session/login') {
        logins++;
        let body = '';
        req.on('data', (c) => (body += c)).on('end', () => {
          const ok = JSON.parse(body || '{}').password === 'right';
          res.statusCode = ok ? 200 : 401;
          res.end(JSON.stringify(ok ? { token: 'tok-1' } : { error: { code: 'unauthorized' } }));
        });
        return;
      }
      if (req.url === '/api/v1/protected') {
        const ok = req.headers.authorization === 'Bearer tok-1';
        if (!ok) refused++;
        res.statusCode = ok ? 200 : 401;
        res.end('{}');
        return;
      }
      if (req.url === '/tables') {
        res.setHeader('www-authenticate', 'Basic realm="private-test-realm"');
        res.statusCode = 401;
        res.end('{}');
        return;
      }
      if (req.url === '/mixed') {
        res.statusCode = ++refused % 2 ? 401 : 503;
        res.end('{}');
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  after(() => { server.close(); });

  const input = (extra: object) => ({ baseUrl: base, vars: { api: base, username: 'u', password: 'right' }, url: '{{api}}/api/v1/protected', requests: 6, concurrency: 2, ...extra });

  it('signs in once and sends the session on every request', async () => {
    logins = 0; refused = 0;
    const r = await runPerformance(input({ signIn: true }));
    assert.equal(r.status, 'passed');
    assert.equal(logins, 1);
    assert.equal(refused, 0);
    assert.equal(r.metrics.success, 6);
  });

  it("can sign in as the administrator when the case asks for 'admin'", async () => {
    logins = 0;
    const r = await runPerformance({ ...input({ signIn: 'admin' }), vars: { api: base, username: 'u', password: 'wrong', admin_username: 'a', admin_password: 'right' } });
    assert.equal(r.status, 'passed');
    assert.equal(logins, 1);
  });

  it('distinguishes a uniform authentication failure from a slow service in the run and review', async () => {
    const r = await runPerformance(input({url:'{{api}}/tables'}));
    assert.equal(r.status, 'failed');
    assert.equal(r.metrics.success, 0);
    assert.equal(r.classification, 'authentication_problem');
    assert.deepEqual(r.metrics.http_status_counts, {401: 6});
    assert.match(r.remarks!.join(' '), /Basic authentication/);
    assert.match(r.remarks!.join(' '), /no Authorization header/);
    assert.doesNotMatch(JSON.stringify(r), /private-test-realm/);
    const failure = recordedFailure(Buffer.from(JSON.stringify({method:'performance', metrics:r.metrics})));
    assert.deepEqual(failure, {http_status:401});
    const finding = review({result_id:'test', lease:'test', definition:{}, history:[],
      current:{status:r.status, classification:r.classification, ...failure}});
    assert.match(finding.observation, /HTTP 401/);
    assert.match(finding.next_step, /authentication/i);
  });

  it('distinguishes a supplied header from a missing one without recording its value', async () => {
    const r = await runPerformance(input({url:'{{api}}/tables', headers:{Authorization:'Bearer synthetic-value'}}));
    assert.equal(r.classification, 'authentication_problem');
    assert.match(r.remarks!.join(' '), /configured credentials/);
    assert.doesNotMatch(JSON.stringify(r), /synthetic-value|no Authorization header/);
  });

  it('does not assume an authentication scheme when the service gives none', async () => {
    const r = await runPerformance(input({}));
    assert.equal(r.classification, 'authentication_problem');
    assert.doesNotMatch(r.remarks!.join(' '), /Basic authentication/);
  });

  it('keeps a benchmark of expected rejections valid', async () => {
    const r = await runPerformance(input({expectStatus:[401, 429]}));
    assert.equal(r.status, 'passed');
    assert.equal(r.metrics.success, 6);
    assert.equal(r.classification, undefined);
  });

  it('does not generalize from the first 401 when other requests fail differently', async () => {
    refused = 0;
    const r = await runPerformance(input({url:'{{api}}/mixed', concurrency:1}));
    assert.equal(r.classification, 'environment_problem');
    assert.deepEqual(r.metrics.http_status_counts, {401:3, 503:3});
    assert.deepEqual(recordedFailure(Buffer.from(JSON.stringify({method:'performance', metrics:r.metrics}))), {});
  });

  it('reports a failed sign-in as an authentication problem and sends no load', async () => {
    refused = 0;
    const r = await runPerformance({ ...input({ signIn: true }), vars: { api: base, username: 'u', password: 'wrong' } });
    assert.equal(r.status, 'error');
    assert.equal(r.classification, 'authentication_problem');
    assert.equal(r.metrics.total_requests, 0);
    assert.equal(refused, 0);
  });

  it('does not infer an HTTP status from legacy, incomplete or transport-only metrics', () => {
    for (const counts of [undefined, {401:5}, {0:6}, {600:6}]) {
      const metrics = {total_requests:6, failed:6, success:0, http_status_counts:counts};
      assert.deepEqual(recordedFailure(Buffer.from(JSON.stringify({method:'performance', metrics}))), {});
    }
  });
});
