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

export function resolveActor(req: FastifyRequest) {
  const workerKey = process.env.WORKER_API_KEY;
  const providedKey = req.headers['x-worker-key'] as string | undefined;
  if (workerKey && providedKey && providedKey === workerKey) {
    req.actor = { id: 'worker', roles: ['worker', 'automation_agent'] };
    return;
  }
  const allowDevHeaders = process.env.RBAC_ALLOW_DEV_HEADERS === 'true' || process.env.RBAC_ENABLED !== 'true';
  if (process.env.RBAC_ENABLED === 'true' && process.env.JWT_SECRET && !allowDevHeaders) {
    req.actor = { id: 'unauthenticated', roles: ['viewer'] };
    return;
  }
  const roleHeader = req.headers['x-actor-roles'] as string | undefined;
  const id = (req.headers['x-actor-id'] as string) || 'anonymous';
  req.actor = { id, roles: parseRoles(roleHeader) };
}

export async function resolveActorAsync(req: FastifyRequest) {
  const workerKey = process.env.WORKER_API_KEY;
  const providedKey = req.headers['x-worker-key'] as string | undefined;
  if (workerKey && providedKey && providedKey === workerKey) {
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
