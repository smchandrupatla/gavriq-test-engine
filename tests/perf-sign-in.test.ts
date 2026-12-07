import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { runPerformance } from '../apps/worker/src/runners/performance.ts';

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

  it('without sign-in the protected route refuses every request', async () => {
    const r = await runPerformance(input({}));
    assert.notEqual(r.status, 'passed');
    assert.equal(r.metrics.success, 0);
  });

  it('reports a failed sign-in as an authentication problem and sends no load', async () => {
    refused = 0;
    const r = await runPerformance({ ...input({ signIn: true }), vars: { api: base, username: 'u', password: 'wrong' } });
    assert.equal(r.status, 'error');
    assert.equal(r.classification, 'authentication_problem');
    assert.equal(r.metrics.total_requests, 0);
    assert.equal(refused, 0);
  });
});
