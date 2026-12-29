import net from 'node:net';

/**
 * Re-points a loopback address ("127.0.0.1", "localhost", "[::1]") at what a containerized worker can reach.
 * `routes` maps a host port to a container on a shared Docker network ("28787=sand-bench-enterprise-api-1:8787"),
 * so the worker skips Docker Desktop's port forwarding, which refused or timed out about a third of the requests
 * under load on 2026-12-27. Any other loopback address goes to `host` (the host gateway); "off" or empty leaves it.
 *
 * A route of FORWARD ("8088=forward") keeps the address as written: the worker listens on 127.0.0.1 at that port itself
 * and passes each connection on to `host` (forwardPort). A deployment that redirects the browser to its own loopback
 * address, such as SFS sending it to its dev sign-in provider on 127.0.0.1:5560 and back to 127.0.0.1:8088, then works
 * in the container as on the host, and 127.0.0.1 stays a secure context for the browser's cookies.
 */
export const FORWARD = 'forward';

export function parseRoutes(spec: string | undefined): Map<string, string> {
  const routes = new Map<string, string>();
  for (const part of (spec || '').split(',')) {
    const [port, target] = part.split('=').map((s) => s.trim());
    if (port && target) routes.set(port, target);
  }
  return routes;
}

export function reachableFrom(value: string, host: string, routes: Map<string, string>): string {
  if (!host || host === 'off') return value;
  return value.replace(/(\bhttps?:\/\/)(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d+)|(?=[/?#]|$))/gi,
    (m: string, scheme: string, port?: string) => {
      const route = port ? routes.get(port) : undefined;
      if (route === FORWARD) return m;
      return `${scheme}${route || (port ? `${host}:${port}` : host)}`;
    });
}

/** Listens on 127.0.0.1:`port` and pipes each connection to `host`:`targetPort` (default the same port). */
export function forwardPort(port: number, host: string, targetPort = port): net.Server {
  const server = net.createServer((client) => {
    const upstream = net.connect(targetPort, host);
    const end = () => { client.destroy(); upstream.destroy(); };
    client.on('error', end);
    upstream.on('error', end);
    client.pipe(upstream).pipe(client);
  });
  server.on('error', (e) => console.warn(`[loopback] cannot forward 127.0.0.1:${port} to ${host}:${targetPort}: ${e.message}`));
  server.listen(port, '127.0.0.1');
  return server;
}
