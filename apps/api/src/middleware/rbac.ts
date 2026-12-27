/**
 * RBAC + identity resolution.
 *
 * Priority:
 * 1. X-Worker-Key matches WORKER_API_KEY → worker role
 * 2. X-Api-Key matches an entry of TRIGGER_API_KEYS ("name:key,name:key") →
 *    automation_agent, acting as app:<name>. For callers that trigger runs
 *    machine-to-machine (deploy pipelines, the application under test).
 * 3. Authorization: Bearer <jwt> verified with JWT_SECRET (HS256) via jose
 * 4. x-actor-id / x-actor-roles headers (dev only unless RBAC_ALLOW_DEV_HEADERS=true)
 */
import type { FastifyRequest, FastifyReply } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import { jwtVerify } from 'jose';
import { query } from '../db/client.js';

export type Role =
  | 'test_admin'
  | 'test_manager'
  | 'test_architect'
  | 'test_engineer'
  | 'developer'
  | 'performance_engineer'
  | 'security_tester'
  | 'release_manager'
  | 'auditor'
  | 'viewer'
  | 'automation_agent'
  | 'worker';

const PERMISSIONS: Record<string, Role[]> = {
  'tests:read': [
    'test_admin', 'test_manager', 'test_architect', 'test_engineer', 'developer',
    'viewer', 'auditor', 'automation_agent', 'release_manager',
    'performance_engineer', 'security_tester',
  ],
  'tests:write': ['test_admin', 'test_manager', 'test_architect', 'test_engineer'],
  'tests:approve': ['test_admin', 'test_manager', 'test_architect'],
  'executions:run': [
    'test_admin', 'test_manager', 'test_engineer', 'developer',
    'automation_agent', 'performance_engineer',
  ],
  'executions:run_performance': ['test_admin', 'performance_engineer'],
  'executions:run_destructive': ['test_admin'],
  'environments:write': ['test_admin', 'test_manager'],
  'environments:deploy': ['test_admin', 'test_manager', 'automation_agent'],
  'workers:manage': ['test_admin', 'worker'],
  'audit:read': ['test_admin', 'auditor', 'test_manager', 'release_manager'],
  'release:decide': ['test_admin', 'release_manager', 'test_manager'],
};

declare module 'fastify' {
  interface FastifyRequest {
    actor?: { id: string; roles: Role[] };
  }
}

function parseRoles(raw: unknown): Role[] {
  if (Array.isArray(raw)) return raw.map(String).map((r) => r.trim()).filter(Boolean) as Role[];
  if (typeof raw === 'string') {
    return raw.split(',').map((r) => r.trim()).filter(Boolean) as Role[];
  }
  return ['viewer'];
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function hasWorkerKey(req: FastifyRequest): boolean {
  const key = process.env.WORKER_API_KEY;
  const provided = req.headers['x-worker-key'];
  return !!key && typeof provided === 'string' && sameSecret(provided, key);
}

function resolveApiKey(provided: string | undefined): { id: string; roles: Role[] } | null {
  if (!provided) return null;
  for (const entry of (process.env.TRIGGER_API_KEYS || '').split(',')) {
    const at = entry.indexOf(':');
    if (at < 1) continue;
    const name = entry.slice(0, at).trim();
    const key = entry.slice(at + 1).trim();
    if (key.length >= 16 && sameSecret(provided, key)) return { id: `app:${name}`, roles: ['automation_agent'] };
  }
  return null;
}

export async function verifyBearer(token: string): Promise<{ id: string; roles: Role[] } | null> {
  const secret = process.env.JWT_SECRET;
  if (!secret) return null;
  try {
    const key = new TextEncoder().encode(secret);
    const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] });
    const id = String(payload.sub || payload.user_id || 'jwt-user');
    const roles = parseRoles(payload.roles ?? payload.role);
    return { id, roles: roles.length ? roles : ['viewer'] };
  } catch (err) {
    console.warn('[jwt] verify failed:', (err as Error).message);
    return null;
  }
}

export async function resolveActorAsync(req: FastifyRequest) {
  if (hasWorkerKey(req)) {
    req.actor = { id: 'worker', roles: ['worker', 'automation_agent'] };
    return;
  }

  const caller = resolveApiKey(req.headers['x-api-key'] as string | undefined);
  if (caller) {
    req.actor = caller;
    return;
  }

  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    const verified = await verifyBearer(token);
    if (verified) {
      req.actor = verified;
      return;
    }
    if (process.env.JWT_SECRET) {
      req.actor = { id: 'invalid-token', roles: ['viewer'] };
      return;
    }
  }

  const allowDevHeaders = process.env.RBAC_ALLOW_DEV_HEADERS === 'true';
  if (process.env.RBAC_ENABLED === 'true' && process.env.JWT_SECRET && !allowDevHeaders) {
    req.actor = { id: 'unauthenticated', roles: ['viewer'] };
    return;
  }

  const roleHeader = req.headers['x-actor-roles'] as string | undefined;
  const id = (req.headers['x-actor-id'] as string) || 'anonymous';
  req.actor = { id, roles: parseRoles(roleHeader) };
}

export function requirePermission(permission: string) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    await resolveActorAsync(req);
    const allowed = PERMISSIONS[permission] || [];
    const has = req.actor?.roles.some((r) => allowed.includes(r) || r === 'test_admin');
    if (!has) {
      return reply.status(403).send({
        error: 'Forbidden',
        permission,
        actor: req.actor?.id,
        roles: req.actor?.roles,
      });
    }
  };
}

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The permission a request needs when RBAC is on, from its method and its route pattern (`/api/v1/runs/:runId`,
 * never the raw URL: the router decodes `%72uns` to `runs`, a rule on the raw URL would not). null = open.
 * A write no rule names needs a permission no role holds, so only test_admin passes.
 */
export function routePermission(method: string, p: string): string | null {
  const read = READS.has(method);
  const readOr = (write: string) => (read ? 'tests:read' : write);

  if (p === '/health' || p === '/ready' || p === '/' || p === '/api/v1/meta') return null;
  // Workers' own calls: the worker key gate guards them (workerKeyGate).
  if (WORKER_ROUTES.has(`${method} ${p}`)) return null;
  // Signed with the project's own HMAC secret (routes/webhook.ts); CI posts build results.
  if (method === 'POST' && (p === '/api/v1/webhooks/git/:projectKey' || p === '/api/v1/build-results')) return null;
  if ((p === '/api/v1/evidence/upload' || p === '/api/v1/evidence/prune') && method === 'POST') return 'workers:manage';
  if (p.startsWith('/api/v1/evidence') && read) return null;
  if (p.startsWith('/api/v1/gpw/')) {
    if (p.endsWith('/release')) return 'release:decide';
    if (p === '/api/v1/gpw/claim' || p === '/api/v1/gpw/complete' ||
        p === '/api/v1/gpw/assignments/claim' || /^\/api\/v1\/gpw\/assignments\/[^/]+\/complete$/.test(p)) {
      return 'workers:manage';
    }
    return readOr('executions:run');
  }
  if (p.startsWith('/api/v1/runs')) return readOr('executions:run');
  if (p.startsWith('/api/v1/deployments') || p.startsWith('/api/v1/deploy-failures')) return readOr('environments:deploy');
  if (p.startsWith('/api/v1/infra')) {
    if (read) return 'tests:read';
    // The infra agent authenticates like a worker (X-Worker-Key).
    if (/^\/api\/v1\/infra\/(jobs\/claim|jobs\/[^/]+\/(progress|complete)|agents\/heartbeat)$/.test(p)) return 'workers:manage';
    return 'environments:deploy';
  }
  if (p.startsWith('/api/v1/work-items')) {
    if (read) return 'tests:read';
    // A builder authenticates like a worker (X-Worker-Key) and may do nothing a person decides.
    const builder = /^\/api\/v1\/work-items\/(claim|offer|[^/]+\/(progress|may-check-in|complete))$/.test(p);
    return builder ? 'workers:manage' : 'tests:approve';
  }
  if (p.startsWith('/api/v1/fix-proposals')) {
    if (read) return 'tests:read';
    if (p === '/api/v1/fix-proposals/claim' || /\/(progress|complete)$/.test(p)) return 'workers:manage';
    if (/\/(apply|reject)$/.test(p)) return 'tests:approve';
  }
  if (p === '/api/v1/ai-proposals/:id/review') return 'tests:approve';
  // The record agent on the operator's machine reports like a worker; starting and saving a recording writes cases.
  if (p === '/api/v1/record/agent' || /^\/api\/v1\/record\/sessions\/[^/]+\/(progress|finished)$/.test(p)) return 'workers:manage';
  if (p.startsWith('/api/v1/record/') && !read) return 'tests:write';
  // Create/update only — leaves sub-paths like .../run-tests, .../policy untouched.
  if (
    (method === 'POST' && (p === '/api/v1/applications' || p === '/api/v1/environments')) ||
    ((method === 'PATCH' || method === 'PUT') && /^\/api\/v1\/(applications|environments)\/[^/]+$/.test(p))
  ) {
    return 'environments:write';
  }
  // Engine-wide switches: settings (fixer write mode), capacity, Sand Bench seeding, worker drain.
  if (!read && (p === '/api/v1/settings' || p === '/api/v1/capacity' || p.startsWith('/api/v1/ops/'))) return 'environments:write';
  if (!read && /^\/api\/v1\/workers\/[^/]+\/(drain|resume)$/.test(p)) return 'workers:manage';
  // Deleting run history is not undone.
  if (method === 'POST' && p === '/api/v1/executions/delete-batch') return 'tests:approve';

  if (read && (p.startsWith('/api/v1/test-cases') || p.startsWith('/api/v1/applications') || p.startsWith('/api/v1/dashboard') || p.startsWith('/api/v1/search') || p.startsWith('/api/v1/test-status') || p.startsWith('/api/v1/build-results') || p.startsWith('/api/v1/workers') || p.startsWith('/api/v1/executions') || p.startsWith('/api/v1/environments') || p.startsWith('/api/v1/suites') || p.startsWith('/api/v1/release-readiness') || p.startsWith('/api/v1/execution-results') || p.startsWith('/api/v1/ui/') || p.startsWith('/api/v1/defect'))) {
    return 'tests:read';
  }
  if (method === 'POST' && (p === '/api/v1/ui/history' || p === '/api/v1/reports')) return 'tests:read';
  if (p.startsWith('/api/v1/schedule') || p.startsWith('/api/v1/insights')) return readOr('executions:run');
  if (!read && (p.startsWith('/api/v1/defect') || p.endsWith('/ingest-defects'))) return 'executions:run';
  // Security scans: the scanner posts with an executions:run token; reading needs tests:read.
  if (p.startsWith('/api/v1/security')) return readOr('executions:run');
  if (!read && (p.startsWith('/api/v1/test-suites') || p.startsWith('/api/v1/suites') || p === '/api/v1/plans')) {
    return /\/(run|run-batch)$/.test(p) ? 'executions:run' : 'tests:write';
  }
  if (!read && (p.startsWith('/api/v1/test-cases') || p.startsWith('/api/v1/quality-reviews'))) return 'tests:write';
  if (p.startsWith('/api/v1/audit')) return 'audit:read';
  // Starting, cancelling and triaging runs.
  if (!read && (p.startsWith('/api/v1/executions') || p.startsWith('/api/v1/execution-results') || p.startsWith('/api/v1/cycle-runs') ||
      p.startsWith('/api/v1/feedback-loop') || p.startsWith('/api/v1/run-fix-loops') || p === '/api/v1/sit-runs' ||
      p === '/api/v1/applications/:id/run-tests' || p === '/api/v1/environments/:id/policy/check')) {
    return 'executions:run';
  }
  return read ? null : 'unlisted-write';
}

/** preHandler when RBAC_ENABLED=true. */
export async function rbacGate(req: FastifyRequest, reply: FastifyReply) {
  const permission = routePermission(req.method, req.routeOptions.url ?? '');
  if (permission) return requirePermission(permission)(req, reply);
}

/** Endpoints only an execution worker calls: claim, report a result, finish, keep alive, register, heartbeat. */
const WORKER_ROUTES = new Set([
  'POST /api/v1/executions/claim',
  'POST /api/v1/executions/:id/results',
  'POST /api/v1/executions/:id/complete',
  'PATCH /api/v1/executions/:id/progress',
  'POST /api/v1/workers/register',
  'POST /api/v1/workers/:id/heartbeat',
]);

/** preHandler, RBAC or not: once the engine has WORKER_API_KEY, the worker endpoints need it in X-Worker-Key. */
export async function workerKeyGate(req: FastifyRequest, reply: FastifyReply) {
  if (!process.env.WORKER_API_KEY || !WORKER_ROUTES.has(`${req.method} ${req.routeOptions.url}`)) return;
  if (!hasWorkerKey(req)) return reply.status(401).send({ error: 'X-Worker-Key required' });
}

const DEFAULT_JWT_SECRETS = new Set(['dev-only-jwt-secret-change-me', 'dev-secret', 'change-me', 'changeme', 'secret']);

/** Why RBAC cannot start with this JWT_SECRET, or null. Without one, dev headers would let anyone name their own roles. */
export function jwtSecretProblem(secret: string | undefined): string | null {
  if (!secret?.trim()) return 'RBAC_ENABLED=true needs JWT_SECRET';
  if (DEFAULT_JWT_SECRETS.has(secret.trim())) return 'RBAC_ENABLED=true needs a JWT_SECRET of its own, not a published default';
  return null;
}

export async function audit(
  req: FastifyRequest,
  action: string,
  resourceType: string,
  resourceId?: string,
  details?: Record<string, unknown>
) {
  try {
    await query(
      `INSERT INTO audit_events (actor_id, action, resource_type, resource_id, details)
       VALUES ($1,$2,$3,$4,COALESCE($5,'{}'::jsonb))`,
      [
        req.actor?.id || 'anonymous',
        action,
        resourceType,
        resourceId ?? null,
        JSON.stringify(details || {}),
      ]
    );
  } catch (err) {
    console.warn('[audit]', (err as Error).message);
  }
}
