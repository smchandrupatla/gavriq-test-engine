import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { forwardPort, parseRoutes, reachableFrom } from '../apps/worker/src/loopback.ts';

const routes = parseRoutes('28787=sand-bench-enterprise-api-1:8787, 28080=sand-bench-enterprise-web-1:80');

test('a routed port goes straight to its container, every other loopback address to the host gateway', () => {
  const r = (v: string) => reachableFrom(v, 'host.docker.internal', routes);
  assert.equal(r('http://127.0.0.1:28787/api/v1/me'), 'http://sand-bench-enterprise-api-1:8787/api/v1/me');
  assert.equal(r('http://localhost:28080'), 'http://sand-bench-enterprise-web-1:80');
  assert.equal(r('http://127.0.0.1:8091/x'), 'http://host.docker.internal:8091/x');
  assert.equal(r('http://127.0.0.1'), 'http://host.docker.internal');
  assert.equal(r('http://127.0.0.1:287870/'), 'http://host.docker.internal:287870/', 'a longer port is not a routed one');
  assert.equal(r('open http://127.0.0.1:28080/login.html then http://127.0.0.1:8090'),
    'open http://sand-bench-enterprise-web-1:80/login.html then http://host.docker.internal:8090');
  assert.equal(r('{"web":"http://127.0.0.1:28080","x":1}'), '{"web":"http://sand-bench-enterprise-web-1:80","x":1}');
  assert.equal(r('http://localhost.example.com/'), 'http://localhost.example.com/', 'a longer host name is not loopback');
  assert.equal(r('https://example.com:28787/'), 'https://example.com:28787/', 'only loopback addresses move');
});

test('with no routes the worker behaves as before, and "off" leaves addresses alone', () => {
  assert.equal(reachableFrom('http://127.0.0.1:28787/', 'host.docker.internal', parseRoutes(undefined)), 'http://host.docker.internal:28787/');
  assert.equal(reachableFrom('http://127.0.0.1:28787/', 'off', routes), 'http://127.0.0.1:28787/');
});

test('a forwarded port keeps its loopback address, and the worker passes each connection on to the host', async () => {
  const fwd = parseRoutes('28787=sand-bench-enterprise-api-1:8787,8088=forward,5560=forward');
  assert.equal(reachableFrom('http://127.0.0.1:8088/sfs/screens/s01-sign-in.html', 'host.docker.internal', fwd), 'http://127.0.0.1:8088/sfs/screens/s01-sign-in.html');
  assert.equal(reachableFrom('http://127.0.0.1:28787/x', 'host.docker.internal', fwd), 'http://sand-bench-enterprise-api-1:8787/x');

  // A local echo server stands in for the host; the forward listens on another free port and must reach it.
  const echo = net.createServer((s) => s.pipe(s));
  await new Promise<void>((done) => echo.listen(0, '127.0.0.1', done));
  const target = (echo.address() as net.AddressInfo).port;
  const probe = net.createServer();
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
  const port = (probe.address() as net.AddressInfo).port;
  await new Promise<void>((done) => probe.close(() => done()));
  const server = forwardPort(port, '127.0.0.1', target);
  await new Promise<void>((done) => server.once('listening', done));
  const reply = await new Promise<string>((done, fail) => {
    const c = net.connect(port, '127.0.0.1', () => c.write('ping'));
    c.on('data', (d) => { done(String(d)); c.end(); });
    c.on('error', fail);
  });
  assert.equal(reply, 'ping');
  await new Promise<void>((done) => server.close(() => done()));
  await new Promise<void>((done) => echo.close(() => done()));
});
