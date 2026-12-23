import type pg from "pg";
import type { DomainEvent } from "./eventBus.ts";

/**
 * Domain-event relay: drains domain_event_outbox into the sandbench.events.v1
 * Kafka topic (Redpanda) through the Confluent-compatible REST Proxy.
 *
 * persistEmitted writes the outbox row in the same transaction as
 * application_events, so an event is either in both or in neither. The worker
 * leases unpublished rows with FOR UPDATE SKIP LOCKED, produces them in one
 * batch, and marks each row published or backs it off. Delivery is
 * at-least-once; consumers dedupe on eventId (the OpenSearch document _id).
 *
 * Topic contract: docs/events/topics/sandbench.events.v1.md
 */

export const EVENT_TOPIC_V1 = "sandbench.events.v1";
const LAKE_SCHEMA_VERSION = 1 as const;

export type LakeEvent = DomainEvent & { schemaVersion: typeof LAKE_SCHEMA_VERSION; tenantId: string };

type KafkaRecord = { key: string; value: LakeEvent };
type ProduceResult = { ok: boolean; reason?: string };
export type Producer = (topic: string, records: KafkaRecord[]) => Promise<ProduceResult[]>;

type Env = Record<string, string | undefined>;

function flag(value: string | undefined): boolean | null {
  const text = String(value ?? "").trim().toLowerCase();
  if (["on", "true", "1", "yes"].includes(text)) return true;
  if (["off", "false", "0", "no"].includes(text)) return false;
  return null;
}

/**
 * Outbox rows are only worth writing when something drains them. Default: on
 * when a broker is configured (SBE_REDPANDA_PROXY). SBE_EVENT_OUTBOX=on|off
 * overrides either way.
 */
export function outboxEnabled(env: Env = process.env): boolean {
  const explicit = flag(env.SBE_EVENT_OUTBOX);
  if (explicit !== null) return explicit;
  return Boolean(String(env.SBE_REDPANDA_PROXY || "").trim());
}

export function eventTopic(env: Env = process.env): string {
  const topic = String(env.SBE_EVENT_TOPIC || "").trim();
  return /^[A-Za-z0-9._-]{1,249}$/.test(topic) ? topic : EVENT_TOPIC_V1;
}

function boundedInt(value: string | undefined, fallback: number, min: number, max: number) {
  // Compose passes unset variables as ""; that means "use the default", not 0.
  if (value === undefined || String(value).trim() === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export type EventRelayConfig = {
  enabled: boolean;
  base: string;
  topic: string;
  batchSize: number;
  idleMs: number;
  retainDays: number;
};

export function eventRelayConfig(env: Env = process.env): EventRelayConfig {
  const base = String(env.SBE_REDPANDA_PROXY || "").trim().replace(/\/$/, "");
  const relay = flag(env.SBE_EVENT_RELAY);
  return {
    enabled: relay !== false && outboxEnabled(env) && Boolean(base),
    base,
    topic: eventTopic(env),
    batchSize: boundedInt(env.SBE_EVENT_RELAY_BATCH, 100, 1, 500),
    idleMs: boundedInt(env.SBE_EVENT_RELAY_IDLE_MS, 1000, 100, 60000),
    retainDays: boundedInt(env.SBE_EVENT_OUTBOX_RETAIN_DAYS, 7, 1, 365),
  };
}

/** The value written to the topic: the DomainEvent plus its tenant and schema version. */
export function toLakeEvent(tenantId: string, body: unknown): LakeEvent {
  const event = (typeof body === "string" ? JSON.parse(body) : body) as DomainEvent | null;
  if (!event || typeof event !== "object" || typeof event.eventId !== "string" || typeof event.eventCode !== "string") {
    throw new Error("outbox body is not a domain event");
  }
  return { ...event, schemaVersion: LAKE_SCHEMA_VERSION, tenantId };
}

/** Seconds until the next attempt after `attempts` failures: 2, 4, 8 ... capped at 5 minutes. */
export function backoffSeconds(attempts: number): number {
  return Math.min(300, 2 ** Math.min(Math.max(attempts, 1), 9));
}

/**
 * Batch producer over the REST Proxy v2 JSON produce API (Redpanda pandaproxy /
 * Confluent REST Proxy). Returns one result per record and never throws.
 */
export function restProxyProducer(base: string, fetchImpl: typeof fetch = fetch, timeoutMs = 5000): Producer {
  const root = base.replace(/\/$/, "");
  return async (topic, records) => {
    if (!records.length) return [];
    const failAll = (reason: string) => records.map(() => ({ ok: false, reason }));
    try {
      const res = await fetchImpl(`${root}/topics/${encodeURIComponent(topic)}`, {
        method: "POST",
        headers: { "content-type": "application/vnd.kafka.json.v2+json", accept: "application/vnd.kafka.v2+json, application/json" },
        body: JSON.stringify({ records }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return failAll(`broker rejected batch (${res.status})`);
      const body = (await res.json().catch(() => null)) as { offsets?: Array<{ error_code?: number | null; error?: string | null }> } | null;
      const offsets = Array.isArray(body?.offsets) ? body.offsets : [];
      if (!offsets.length) return failAll("broker returned no offsets");
      const rejection = (offset: { error_code?: number | null; error?: string | null }) =>
        `broker rejected record (error_code ${offset.error_code}${offset.error ? `: ${offset.error}` : ""})`;
      // Confluent's REST Proxy returns one offset per record. Redpanda's pandaproxy
      // returns one per partition batch, so records cannot be matched to offsets:
      // the batch succeeded only if no offset carries an error.
      if (offsets.length === records.length) {
        return offsets.map((offset) => (offset?.error_code ? { ok: false, reason: rejection(offset) } : { ok: true }));
      }
      const failed = offsets.find((offset) => offset?.error_code);
      return failed ? failAll(rejection(failed)) : records.map(() => ({ ok: true }));
    } catch (err) {
      return failAll(err instanceof Error ? err.message : "broker unreachable");
    }
  };
}

type OutboxRow = { event_id: string; tenant_id: string; body: unknown; attempts: number };

export type RelayResult = { leased: number; published: number; failed: number };

/** Lease one batch, produce it, and record each row's outcome. One transaction; discards client if ROLLBACK fails. */
export async function relayOnce(
  pool: Pick<pg.Pool, "connect">,
  producer: Producer,
  options: { topic?: string; batchSize?: number } = {}
): Promise<RelayResult> {
  const topic = options.topic || EVENT_TOPIC_V1;
  const batchSize = options.batchSize || 100;
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const leased = await client.query(
      `SELECT event_id, tenant_id, body, attempts
       FROM domain_event_outbox
       WHERE published_at IS NULL AND next_attempt_at <= now()
       ORDER BY created_at
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [batchSize]
    );
    const rows = leased.rows as OutboxRow[];
    if (!rows.length) {
      await client.query("COMMIT");
      return { leased: 0, published: 0, failed: 0 };
    }

    const published: string[] = [];
    const failed: Array<{ id: string; reason: string; attempts: number }> = [];
    const sendable: Array<{ row: OutboxRow; record: KafkaRecord }> = [];
    for (const row of rows) {
      try {
        sendable.push({ row, record: { key: row.tenant_id, value: toLakeEvent(row.tenant_id, row.body) } });
      } catch (err) {
        failed.push({ id: row.event_id, reason: err instanceof Error ? err.message : "invalid outbox body", attempts: row.attempts });
      }
    }

    let results: ProduceResult[] = [];
    try {
      results = await producer(topic, sendable.map((item) => item.record));
    } catch (err) {
      results = sendable.map(() => ({ ok: false, reason: err instanceof Error ? err.message : "produce failed" }));
    }
    sendable.forEach((item, index) => {
      const result = results[index];
      if (result?.ok) published.push(item.row.event_id);
      else failed.push({ id: item.row.event_id, reason: result?.reason || "no produce result", attempts: item.row.attempts });
    });

    if (published.length) {
      await client.query(
        `UPDATE domain_event_outbox
         SET published_at = now(), attempts = attempts + 1, last_error = NULL
         WHERE event_id = ANY($1::text[])`,
        [published]
      );
    }
    if (failed.length) {
      await client.query(
        `UPDATE domain_event_outbox AS o
         SET attempts = o.attempts + 1,
             last_error = f.reason,
             next_attempt_at = now() + make_interval(secs => f.secs)
         FROM unnest($1::text[], $2::text[], $3::int[]) AS f(id, reason, secs)
         WHERE o.event_id = f.id`,
        [failed.map((row) => row.id), failed.map((row) => row.reason.slice(0, 500)), failed.map((row) => backoffSeconds(row.attempts + 1))]
      );
    }
    await client.query("COMMIT");
    return { leased: rows.length, published: published.length, failed: failed.length };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {
      discard = true;
    });
    throw error;
  } finally {
    if (discard) client.release(true);
    else client.release();
  }
}

/** Delete published rows older than `retainDays`. Unpublished rows are never pruned. */
export async function pruneOutbox(pool: Pick<pg.Pool, "query">, retainDays: number): Promise<number> {
  const result = await pool.query(
    `DELETE FROM domain_event_outbox
     WHERE published_at IS NOT NULL AND published_at < now() - make_interval(days => $1)`,
    [retainDays]
  );
  return result.rowCount || 0;
}
