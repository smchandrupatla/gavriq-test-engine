// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// A test case can be addressed by its key however long the test's name made it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { ROUTER_OPTIONS } from '../apps/api/src/router-options.ts';

test('a case key longer than the router default reaches the route', async () => {
  const app = Fastify({ routerOptions: ROUTER_OPTIONS });
  app.delete<{ Params: { id: string } }>('/api/v1/test-cases/:id', async (req) => ({ id: req.params.id }));
  const key = `SIT-${'A'.repeat(196)}`;
  const res = await app.inject({ method: 'DELETE', url: `/api/v1/test-cases/${key}` });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().id, key);
  await app.close();
});

test('the API server uses these router options', () => {
  const server = readFileSync(new URL('../apps/api/src/server.ts', import.meta.url), 'utf8');
  assert.match(server, /routerOptions: ROUTER_OPTIONS/);
});
