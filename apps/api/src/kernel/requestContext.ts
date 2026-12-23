// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// Per-request audit context (KAN-2752). One AsyncLocalStorage store is opened for every API request so that
// writeAudit can record "from where" (request id, session, IP, user agent) without every call site passing it, and so
// the response hook can tell whether a successful write left an audit row behind (the `biz.audit.gap` tripwire).
import { AsyncLocalStorage } from "node:async_hooks";

/** What the audit trail needs to know about the request being served. */
export type RequestAuditContext = {
  /** The request itself, read lazily because the caller is only known after authentication (preHandler). */
  request: { id?: string; ip?: string; headers?: Record<string, unknown>; auth?: { sessionId?: string; apiKeyId?: string } | null };
  /** Set to true by writeAudit when an audit row was written during this request. */
  auditRecorded: boolean;
  /** Keys already recorded once in this request (for example one `viewed_override` per asset), so a handler that reads an asset three times writes one row. */
  once: Set<string>;
};

const storage = new AsyncLocalStorage<RequestAuditContext>();
// Also keyed by the request object: Fastify runs onResponse from the socket's finish event, which may not be inside
// the AsyncLocalStorage scope, so the response hook reads the context through the request, not through the store.
const byRequest = new WeakMap<object, RequestAuditContext>();

/**
 * Runs `fn` with a fresh audit context for `request`. Used by the onRequest hook: everything the request does,
 * including awaited database work, then sees the same context.
 */
export function runWithRequestContext<T>(request: RequestAuditContext["request"], fn: () => T): T {
  const ctx: RequestAuditContext = { request, auditRecorded: false, once: new Set() };
  byRequest.set(request, ctx);
  return storage.run(ctx, fn);
}

/** The audit context opened for `request` by runWithRequestContext, readable from any hook (undefined if none was opened). */
export function contextOfRequest(request: object): RequestAuditContext | undefined {
  return byRequest.get(request);
}

/** The context of the request being served, or undefined outside a request (jobs, startup, unit tests). */
export function currentRequestContext(): RequestAuditContext | undefined {
  return storage.getStore();
}

/**
 * Called by writeAudit after it has written a row, so the response hook knows this request left a trace.
 * Known limit: the flag is set when the INSERT runs, not when its transaction commits, so a row that is later rolled
 * back still counts and the tripwire misses that one gap. The tripwire is a best-effort detector, not proof a row exists.
 */
export function markAuditRecorded(): void {
  const store = storage.getStore();
  if (store) store.auditRecorded = true;
}

/**
 * The "where from" columns of an audit row for the current request: request id, session id, IP and user agent.
 * Each is null outside a request. The user agent is cut to 200 characters so a hostile header cannot bloat the table.
 */
export function auditOrigin(): { requestId: string | null; sessionId: string | null; ip: string | null; userAgent: string | null; apiKeyId: string | null } {
  const ctx = storage.getStore();
  if (!ctx) return { requestId: null, sessionId: null, ip: null, userAgent: null, apiKeyId: null };
  const { request } = ctx;
  const ua = request.headers?.["user-agent"];
  return {
    requestId: request.id ? String(request.id) : null,
    sessionId: request.auth?.sessionId ?? null,
    ip: request.ip ? String(request.ip) : null,
    userAgent: typeof ua === "string" && ua ? ua.slice(0, 200) : null,
    apiKeyId: request.auth?.apiKeyId ?? null,
  };
}

/**
 * Mutating routes that legitimately write no audit row: browser telemetry and demo replays, not changes to customer
 * data or security settings. Each needs a reason; adding a data-changing route here instead of auditing it is a defect.
 */
export const AUDIT_GAP_EXEMPT: ReadonlyMap<string, string> = new Map([
  ["POST /api/v1/events/emit", "the browser's own telemetry; it is the event stream, not a change to data"],
  ["POST /api/v1/ux/replay", "replays a recorded UI session in the browser; changes nothing"],
  ["POST /api/v1/ux/demo/n2", "demo-only screen exercise with no stored state"],
]);

/**
 * True when a request changed data (mutating method, 2xx answer) yet no audit row was written and the route is not
 * exempt. The response hook turns this into a mandatory `biz.audit.gap` event naming the route template, so an
 * unaudited write shows up in the trail instead of staying invisible.
 */
export function isAuditGap(input: { method: string; status: number; auditRecorded: boolean; route: string | null | undefined }): boolean {
  if (!/^(POST|PUT|PATCH|DELETE)$/i.test(input.method)) return false;
  if (input.status < 200 || input.status > 299) return false;
  if (input.auditRecorded) return false;
  if (!input.route) return false;
  return !AUDIT_GAP_EXEMPT.has(`${input.method.toUpperCase()} ${input.route}`);
}

/**
 * True the first time `key` is seen in the current request, false afterwards; always true outside a request.
 * Used to write one `viewed_override` row per asset per request instead of one per read.
 */
export function firstTimeInRequest(key: string): boolean {
  const store = storage.getStore();
  if (!store) return true;
  if (store.once.has(key)) return false;
  store.once.add(key);
  return true;
}
