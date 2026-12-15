import { defined } from "../kernel/assert.ts";
import type pg from "pg";
import { EVENT_CATALOG, getEventDefinition, type EventClass, type EventOutcome } from "./eventCatalog.ts";
import { csvEscape } from "./csvEscape.ts";
import { errors } from "../kernel/errors.ts";

export type DomainEvent = {
  eventId: string;
  eventCode: string;
  class: EventClass;
  outcome: EventOutcome;
  occurredAt: string;
  application: string;
  environment: string;
  actor: { userId?: string; username?: string; tenantId?: string };
  context: {
    screenId?: string;
    screenName?: string;
    menuAssetId?: string;
    submenuAssetId?: string;
    assetId?: string;
    assetKind?: string;
    label?: string;
    icon?: string;
    color?: string;
    variant?: string;
    requestId?: string;
    sessionId?: string;
    ip?: string;
    userAgent?: string;
    method?: string;
    path?: string;
    direction?: "inbound" | "outbound";
  };
  action: string;
  entity: { type: string; id?: string; name?: string; replay?: string };
  history: Array<{ at: string; action: string; note?: string }>;
  payload?: Record<string, unknown>;
  telemetry?: Record<string, unknown>;
  error?: { code: string; message: string; resolution?: string[] };
  supplementary: Record<string, unknown>;
  custom: Record<string, unknown>;
};

type EventToggle = {
  enabled: boolean;
  emitJson: boolean;
  emitCsv: boolean;
  emitXlsx: boolean;
  extra: Record<string, unknown>;
};

export type EventFrameworkConfig = {
  enabled: boolean;
  formats: Array<"json" | "csv" | "xlsx">;
  events: Record<string, EventToggle>;
};

const store: DomainEvent[] = [];

export const DEFAULT_FRAMEWORK: EventFrameworkConfig = {
  enabled: true,
  formats: ["json"],
  events: Object.fromEntries(
    EVENT_CATALOG.map((row) => [row.code, { enabled: true, emitJson: true, emitCsv: false, emitXlsx: false, extra: {} }])
  ),
};

export function parseFramework(value: unknown): EventFrameworkConfig {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const events = { ...DEFAULT_FRAMEWORK.events };
  if (row.events && typeof row.events === "object") {
    for (const [code, raw] of Object.entries(row.events as Record<string, EventToggle>)) {
      events[code] = { ...events[code], ...raw };
    }
  }
  const formats = Array.isArray(row.formats) ? (row.formats as EventFrameworkConfig["formats"]) : DEFAULT_FRAMEWORK.formats;
  return { enabled: row.enabled !== false, formats, events };
}

const FORMATS = ["json", "csv", "xlsx"] as const;

/**
 * Applies a partial framework change on top of the stored one (KAN-1972): a field that is absent keeps its stored
 * value, so saving only `enabled` no longer resets every per-event switch. Throws a 422 naming the field.
 */
export function mergeFramework(current: EventFrameworkConfig, patch: unknown): EventFrameworkConfig {
  if (patch !== undefined && patch !== null && (typeof patch !== "object" || Array.isArray(patch))) throw errors.validation("Event framework settings are invalid", { value: "must be an object" });
  const row = (patch || {}) as Record<string, unknown>;
  const fields: Record<string, string> = {};
  let enabled = current.enabled;
  let formats = current.formats;
  const events = { ...current.events };
  if (row.enabled !== undefined) {
    if (typeof row.enabled !== "boolean") fields.enabled = "must be true or false";
    else enabled = row.enabled;
  }
  if (row.formats !== undefined) {
    if (!Array.isArray(row.formats) || !row.formats.length || row.formats.some((f) => !(FORMATS as readonly unknown[]).includes(f))) fields.formats = "must be a non-empty list of json, csv or xlsx";
    else formats = [...new Set(row.formats)] as EventFrameworkConfig["formats"];
  }
  if (row.events !== undefined) {
    if (!row.events || typeof row.events !== "object" || Array.isArray(row.events)) fields.events = "must be an object of event code to switches";
    else {
      for (const [code, raw] of Object.entries(row.events as Record<string, unknown>)) {
        const toggle = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
        const switches = ["enabled", "emitJson", "emitCsv", "emitXlsx"] as const;
        if (!Object.hasOwn(DEFAULT_FRAMEWORK.events, code)) fields[`events.${code}`] = "unknown event code";
        else if (!toggle || switches.some((k) => toggle[k] !== undefined && typeof toggle[k] !== "boolean") || (toggle.extra !== undefined && (!toggle.extra || typeof toggle.extra !== "object" || Array.isArray(toggle.extra)))) fields[`events.${code}`] = "switches must be true or false and extra an object";
        else {
          // Only the known switches are copied, so a request cannot store arbitrary keys.
          const next: EventToggle = { ...defined(events[code], "the stored event toggle") };
          for (const k of switches) if (typeof toggle[k] === "boolean") next[k] = toggle[k] as boolean;
          if (toggle.extra !== undefined) next.extra = toggle.extra as Record<string, unknown>;
          events[code] = next;
        }
      }
    }
  }
  if (Object.keys(fields).length) throw errors.validation("Event framework settings are invalid", fields);
  return { enabled, formats, events };
}

/**
 * True for events a tenant may never switch off: authentication and session events, access and permission changes,
 * users, roles, tenants, secrets and keys, settings changes (including the event framework itself), any failure or
 * denial, and (the audit floor, security review F2 and owner decision D1, 2026-12-14) every `api.*` request event, so
 * a tenant administrator cannot silence the trail of what was done or looked at. emitDomainEvent skips the tenant's
 * framework switches for these (KAN-2035, KAN-2751).
 *
 * Writes (`api.post|put|patch|delete.*`) are always mandatory. Reads (`api.get.*`) are mandatory by default; the
 * platform operator, not a tenant, may set SBE_AUDIT_READS=sensitive to let a tenant silence ordinary page-load reads
 * again, except reads of security, audit, secret and key data, which stay mandatory.
 * @param env the environment to read SBE_AUDIT_READS from; a parameter so tests do not touch process.env
 */
export function isMandatoryAuditEvent(code: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (/(^|\.)(fail|failed|failure|denied|error|rejected)$/.test(code) && !/^(tec|biz\.draft)\./.test(code)) return true;
  if (/^api\.(post|put|patch|delete)\./.test(code)) return true;
  if (code.startsWith("api.get.") && !/(^|\.)(security|audit|secrets?|keys?)(\.|$)/.test(code)) return env.SBE_AUDIT_READS !== "sensitive";
  return /(^|\.)(auth|authenticator|login|logout|sessions?|security|access|permissions?|roles?|users?|apikeys?|keys?|secrets?|credentials?|tenants?|invites?|settings|audit|eventing|support_contact)(\.|$)/.test(code);
}

// The saved framework per tenant, so emitDomainEvent (synchronous and called from everywhere) applies it. Each entry
// remembers when it was read. A process-local copy goes stale when another replica saves, so persistEmitted refreshes an
// entry older than the TTL in the background (KAN-2040); the stale copy keeps being used until the refresh lands.
const tenantFrameworks = new Map<string, { config: EventFrameworkConfig; at: number }>();
// One read in flight per tenant (KAN-2041), and a short back-off after a failed read so an unhealthy database is not
// queried again by every event that follows.
const frameworkReads = new Map<string, Promise<EventFrameworkConfig>>();
const frameworkReadFailedAt = new Map<string, number>();

function boundedMs(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 3_600_000 && value !== undefined && value !== "" ? n : fallback;
}
/** How long a tenant's remembered framework is trusted before it is read again (SBE_EVENT_FRAMEWORK_TTL_MS, default 30 s). */
function frameworkTtlMs(env: NodeJS.ProcessEnv = process.env): number { return boundedMs(env.SBE_EVENT_FRAMEWORK_TTL_MS, 30_000); }
/** How long after a failed read the database is left alone (SBE_EVENT_FRAMEWORK_BACKOFF_MS, default 5 s). */
function frameworkBackoffMs(env: NodeJS.ProcessEnv = process.env): number { return boundedMs(env.SBE_EVENT_FRAMEWORK_BACKOFF_MS, 5_000); }

/** Remembers the framework a tenant has saved so later emissions for that tenant follow it. */
export function setTenantFramework(tenantId: string, config: EventFrameworkConfig, now: number = Date.now()) {
  tenantFrameworks.set(tenantId, { config, at: now });
  frameworkReadFailedAt.delete(tenantId);
}

/** Whether the tenant's framework should be read again: never read, or older than the TTL, and not just failed. */
export function frameworkNeedsRefresh(tenantId: string, now: number = Date.now()): boolean {
  const failed = frameworkReadFailedAt.get(tenantId);
  if (failed !== undefined && now - failed < frameworkBackoffMs()) return false;
  const entry = tenantFrameworks.get(tenantId);
  return !entry || now - entry.at >= frameworkTtlMs();
}

/** Forgets every remembered framework, in-flight read and failure. For tests and a full reload. */
export function resetFrameworkCache() {
  tenantFrameworks.clear();
  frameworkReads.clear();
  frameworkReadFailedAt.clear();
}

/**
 * Reads the tenant's saved framework and remembers it for emissions. Concurrent reads for one tenant share a single query.
 * A failed read falls back to the defaults, is not remembered as a framework, and is not retried for a short back-off,
 * except with `strict`, which a save uses so a failed read is never mistaken for "nothing saved" (and is never shared).
 */
export async function readFramework(pool: pg.Pool | null, tenantId: string, strict = false): Promise<EventFrameworkConfig> {
  if (!pool) return { ...DEFAULT_FRAMEWORK };
  if (strict) return queryFramework(pool, tenantId, true);
  const inFlight = frameworkReads.get(tenantId);
  if (inFlight) return inFlight;
  const read = queryFramework(pool, tenantId, false).finally(() => { frameworkReads.delete(tenantId); });
  frameworkReads.set(tenantId, read);
  return read;
}

async function queryFramework(pool: pg.Pool, tenantId: string, strict: boolean): Promise<EventFrameworkConfig> {
  try {
    const { withTenant } = await import("../db/pool.ts");
    const rows = await withTenant(pool, tenantId, async (client) => {
      const result = await client.query(`SELECT value FROM platform_settings WHERE tenant_id = $1 AND key = 'domain_event_framework'`, [tenantId]);
      return result.rows;
    });
    const config = rows[0] ? parseFramework(rows[0].value) : { ...DEFAULT_FRAMEWORK };
    setTenantFramework(tenantId, config);
    return config;
  } catch (error) {
    if (strict) throw error;
    frameworkReadFailedAt.set(tenantId, Date.now());
    return { ...DEFAULT_FRAMEWORK };
  }
}

/**
 * Changes one tenant setting in a single transaction under an advisory lock, so two administrators saving different fields
 * at once cannot overwrite each other. `compute` gets the stored value (undefined when none) and returns what to store.
 */
export async function updateSettingLocked<T>(pool: pg.Pool, tenantId: string, key: string, compute: (stored: unknown) => T): Promise<T> {
  const { withTenant } = await import("../db/pool.ts");
  return withTenant(pool, tenantId, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${tenantId}:${key}`]);
    const stored = await client.query(`SELECT value FROM platform_settings WHERE tenant_id = $1 AND key = $2`, [tenantId, key]);
    const next = compute(stored.rows[0]?.value);
    await client.query(
      `INSERT INTO platform_settings (tenant_id, key, value) VALUES ($1,$2,$3::jsonb)
       ON CONFLICT (tenant_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [tenantId, key, JSON.stringify(next)]
    );
    return next;
  });
}

export function listEmitted() {
  return store.slice(0, 1000);
}

export function emitDomainEvent(input: {
  code: string;
  outcome?: EventOutcome;
  actor?: DomainEvent["actor"];
  entity?: DomainEvent["entity"];
  history?: DomainEvent["history"];
  payload?: Record<string, unknown>;
  telemetry?: Record<string, unknown>;
  error?: DomainEvent["error"];
  supplementary?: Record<string, unknown>;
  custom?: Record<string, unknown>;
  config?: EventFrameworkConfig;
  context?: DomainEvent["context"];
}): DomainEvent | null {
  let def = getEventDefinition(input.code);
  if (!def && (input.code.startsWith("api.") || input.code.startsWith("gui."))) {
    def = {
      code: input.code,
      class: "business",
      action: "act",
      entity: "entity",
      title: input.code,
      description: input.code,
      when: input.code,
      precedes: [],
      follows: [],
      mandatory: [],
      optional: [],
      sample: {},
    };
  }
  if (!def) return null;
  const config = input.config || (input.actor?.tenantId ? tenantFrameworks.get(input.actor.tenantId)?.config : undefined) || DEFAULT_FRAMEWORK;
  // KAN-2035: security and audit events are mandatory, so a tenant switching its framework or one event off cannot erase them.
  // KAN-2507: gui.* events are the browser's own telemetry, never mandatory audit evidence, whatever words their code holds.
  const mandatory = !input.code.startsWith("gui.") && isMandatoryAuditEvent(input.code);
  if (!config.enabled && !mandatory) return null;
  const toggle = config.events[input.code] || DEFAULT_FRAMEWORK.events[input.code];
  if (toggle && toggle.enabled === false && !mandatory) return null;
  const event: DomainEvent = {
    eventId: `evt_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`,
    eventCode: def.code,
    class: def.class,
    outcome: input.outcome || (def.code.includes("fail") ? "failure" : "success"),
    occurredAt: new Date().toISOString(),
    application: "sand-bench-enterprise",
    environment: process.env.ENVIRONMENT_CLASSIFICATION || "development",
    actor: input.actor || {},
    context: input.context || {},
    action: def.action,
    entity: input.entity || { type: def.entity },
    history: input.history || [{ at: new Date().toISOString(), action: def.action }],
    payload: input.payload,
    telemetry: input.telemetry,
    error: input.error || (def.resolution ? { code: def.code, message: def.title, resolution: def.resolution } : undefined),
    supplementary: { ...(toggle?.extra || {}), ...(input.supplementary || {}) },
    custom: input.custom || {},
  };
  store.unshift(event);
  if (store.length > 1000) store.length = 1000;
  return event;
}

/**
 * Emits a domain event with emitDomainEvent and stores it durably (persistEmitted), for a handler that has already done its
 * write. Best effort: an audit write that fails must never fail or change the request it describes, so nothing is thrown.
 */
export async function emitAndPersist(pool: pg.Pool | null, tenantId: string, input: Parameters<typeof emitDomainEvent>[0]): Promise<void> {
  try {
    const event = emitDomainEvent(input);
    if (event) await persistEmitted(pool, tenantId, event);
  } catch {
    /* the event is lost, the request is not */
  }
}

export function eventsToCsv(rows: DomainEvent[]) {
  const header = ["eventId", "eventCode", "class", "outcome", "occurredAt", "actor", "action", "entity", "error"].map(csvEscape).join(",");
  const lines = rows.map((row) =>
    [
      row.eventId,
      row.eventCode,
      row.class,
      row.outcome,
      row.occurredAt,
      row.actor.username || row.actor.userId || "",
      row.action,
      row.entity.type,
      row.error?.message || "",
    ].map((cell) => csvEscape(cell)).join(",")
  );
  return [header, ...lines].join("\n");
}

/** XML 1.0 text: escape markup and drop characters that are illegal in XML 1.0. */
function xmlText(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function eventsToXlsxXml(rows: DomainEvent[]) {
  const cells = rows
    .map(
      (row) =>
        `<Row><Cell><Data ss:Type="String">${xmlText(row.eventCode)}</Data></Cell><Cell><Data ss:Type="String">${xmlText(row.class)}</Data></Cell><Cell><Data ss:Type="String">${xmlText(row.outcome)}</Data></Cell></Row>`
    )
    .join("");
  return `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="events"><Table>${cells}</Table></Worksheet></Workbook>`;
}

export function outboxRow(tenantId: string, event: DomainEvent) {
  return {
    event_id: event.eventId,
    tenant_id: tenantId,
    event_code: event.eventCode,
    class: event.class,
    outcome: event.outcome,
    body: JSON.stringify(event),
    published_at: null as string | null,
  };
}

export function replayOutbox(rows: Array<{ body: string }>): DomainEvent[] {
  return rows.map((row) => JSON.parse(row.body) as DomainEvent);
}

// The outbox row is written in the same transaction as application_events, so the
// event relay (eventRelay.ts) publishes exactly what was recorded.
export async function persistEmitted(pool: pg.Pool | null, tenantId: string, event: DomainEvent, options: { outbox?: boolean } = {}) {
  if (!pool) return;
  // After a restart the saved framework is not known yet, and another replica may have changed it since: refresh it in the
  // background (one read per tenant, with a back-off after a failure) so this tenant's later events follow it (KAN-2040, KAN-2041).
  if (frameworkNeedsRefresh(tenantId)) void readFramework(pool, tenantId).catch(() => undefined);
  try {
    const { withTenant } = await import("../db/pool.ts");
    const { outboxEnabled } = await import("./eventRelay.ts");
    const outbox = options.outbox ?? outboxEnabled();
    await withTenant(pool, tenantId, async (client) => {
      await client.query(
        `INSERT INTO application_events
         (event_id, tenant_id, event_code, class, outcome, occurred_at, application, actor_user_id, screen_id, asset_id, event)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
         ON CONFLICT (event_id) DO NOTHING`,
        [event.eventId, tenantId, event.eventCode, event.class, event.outcome, event.occurredAt, event.application, event.actor.userId || null, event.context.screenId || null, event.context.assetId || null, JSON.stringify(event)]
      );
      if (outbox) {
        const row = outboxRow(tenantId, event);
        await client.query(
          `INSERT INTO domain_event_outbox (event_id, tenant_id, event_code, class, outcome, body)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb)
           ON CONFLICT (event_id) DO NOTHING`,
          [row.event_id, row.tenant_id, row.event_code, row.class, row.outcome, row.body]
        );
      }
    });
  } catch {
    /* memory remains */
  }
}
