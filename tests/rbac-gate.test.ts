import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { SignJWT } from 'jose';
import { rbacGate, workerKeyGate, routePermission, jwtSecretProblem } from '../apps/api/src/middleware/rbac.ts';

const SECRET = 'rbac-gate-test-secret-0123456789abcdef';
const saved = { ...process.env };

async function bearer(roles: string) {
  const jwt = await new SignJWT({ roles }).setProtectedHeader({ alg: 'HS256' }).setSubject('tester').sign(new TextEncoder().encode(SECRET));
  return { authorization: `Bearer ${jwt}` };
}

function engine() {
  const app = Fastify();
  app.addHook('preHandler', rbacGate);
  app.addHook('preHandler', workerKeyGate);
  const ok = async () => ({ ok: true });
  app.post('/api/v1/runs', ok);
  app.post('/api/v1/brand-new-write', ok);
  app.post('/api/v1/executions/:id/results', ok);
  return app;
}

describe('access control (RBAC on)', () => {
  before(() => {
    process.env.RBAC_ENABLED = 'true';
    process.env.JWT_SECRET = SECRET;
    delete process.env.RBAC_ALLOW_DEV_HEADERS;
    delete process.env.WORKER_API_KEY;
  });
  after(() => { process.env = saved; });

  it('an encoded path reaches the same rule as the plain one', async () => {
    const app = engine();
    const plain = await app.inject({ method: 'POST', url: '/api/v1/runs', payload: {} });
    const encoded = await app.inject({ method: 'POST', url: '/api/v1/%72uns', payload: {} });
    assert.equal(plain.statusCode, 403);
    assert.equal(encoded.statusCode, 403, 'the raw-path bypass is closed');
    const engineer = await app.inject({ method: 'POST', url: '/api/v1/%72uns', payload: {}, headers: await bearer('test_engineer') });
    assert.equal(engineer.statusCode, 200);
  });

  it('a write no rule names is refused to everyone but test_admin', async () => {
    const app = engine();
    assert.equal(routePermission('POST', '/api/v1/brand-new-write'), 'unlisted-write');
    assert.equal(routePermission('GET', '/api/v1/brand-new-read'), null);
    const engineer = await app.inject({ method: 'POST', url: '/api/v1/brand-new-write', payload: {}, headers: await bearer('test_engineer') });
    assert.equal(engineer.statusCode, 403);
    const admin = await app.inject({ method: 'POST', url: '/api/v1/brand-new-write', payload: {}, headers: await bearer('test_admin') });
    assert.equal(admin.statusCode, 200);
  });

  it('cancelling every run, deleting history and the fixer switch need a named permission', () => {
    assert.equal(routePermission('POST', '/api/v1/executions/cancel-all'), 'executions:run');
    assert.equal(routePermission('POST', '/api/v1/executions/delete-batch'), 'tests:approve');
    assert.equal(routePermission('PUT', '/api/v1/settings'), 'environments:write');
  });

  it('refuses to start without a JWT secret of its own', () => {
    assert.ok(jwtSecretProblem(undefined));
    assert.ok(jwtSecretProblem('  '));
    assert.ok(jwtSecretProblem('dev-secret'));
    assert.equal(jwtSecretProblem(SECRET), null);
  });
});

describe('worker key', () => {
  before(() => { delete process.env.RBAC_ENABLED; });
  after(() => { process.env = saved; });

  it('is required on a worker post once the engine has one, and not before', async () => {
    const app = Fastify();
    app.addHook('preHandler', workerKeyGate);
    app.post('/api/v1/executions/:id/results', async () => ({ ok: true }));
    const post = (headers: Record<string, string> = {}) =>
      app.inject({ method: 'POST', url: '/api/v1/executions/e1/results', payload: {}, headers });

    delete process.env.WORKER_API_KEY;
    assert.equal((await post()).statusCode, 200, 'no key configured: the local stack keeps working');

    process.env.WORKER_API_KEY = 'worker-key-for-the-test-0123456789';
    assert.equal((await post()).statusCode, 401);
    assert.equal((await post({ 'x-worker-key': 'wrong' })).statusCode, 401);
    assert.equal((await post({ 'x-worker-key': 'worker-key-for-the-test-0123456789' })).statusCode, 200);
  });
});
