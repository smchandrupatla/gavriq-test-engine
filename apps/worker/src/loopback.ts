/**
 * Re-points a loopback address ("127.0.0.1", "localhost", "[::1]") at what a containerized worker can reach.
 * `routes` maps a host port to a container on a shared Docker network ("28787=sand-bench-enterprise-api-1:8787"),
 * so the worker skips Docker Desktop's port forwarding, which refused or timed out about a third of the requests
 * under load on 2026-12-27. Any other loopback address goes to `host` (the host gateway); "off" or empty leaves it.
 */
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
    (_m, scheme: string, port?: string) => `${scheme}${(port && routes.get(port)) || (port ? `${host}:${port}` : host)}`);
}
