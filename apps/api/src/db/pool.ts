import pg from "pg";
import { DEFAULT_TENANT_ID } from "../kernel/config.ts";

export type PostgresEnv = NodeJS.Dict<string>;

/**
 * Render Postgres requires TLS. Enable when DATABASE_SSL=true,
 * the URL asks for sslmode=require, or the host is *.render.com.
 * Default verify is off so the internal Render hostname still connects.
 */
export function postgresClientOptions(connectionString: string, env: PostgresEnv = process.env) {
  const flag = String(env.DATABASE_SSL || "").toLowerCase();
  const sslRequired =
    flag === "true" ||
    flag === "1" ||
    flag === "require" ||
    /sslmode=(require|verify-ca|verify-full)/i.test(connectionString) ||
    /\.render\.com[:/?]/i.test(connectionString);
  if (!sslRequired) {
    return { connectionString };
  }
  return {
    connectionString,
    ssl: { rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED === "true" },
  };
}

const DEFAULT_STATEMENT_TIMEOUT_MS = 30_000;
const DEFAULT_IDLE_IN_TRANSACTION_TIMEOUT_MS = 300_000;
const DEFAULT_WORKER_STATEMENT_TIMEOUT_MS = 300_000;

/** A whole number of milliseconds from an environment value; anything else (unset, empty, negative, fractional, text) is the fallback. */
function timeoutMs(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return value !== undefined && value.trim() !== "" && Number.isInteger(n) && n >= 0 ? n : fallback;
}

/**
 * Server-side timeouts every pool connection starts with (KAN-2528), so one runaway query or a
 * transaction left open cannot hold a connection and its locks indefinitely. DB_STATEMENT_TIMEOUT_MS
 * (default 30000) bounds each statement; DB_IDLE_IN_TRANSACTION_TIMEOUT_MS (default 300000) ends a
 * session that sits idle inside a transaction. 0 switches one off (the option is then not sent).
 * Only the pools use this: the migration clients (postgresClientOptions) keep their own explicit
 * statement and lock timeouts. A transaction can still raise its own limit for one known-long
 * statement with set_config('statement_timeout', ..., true), as the search executor does.
 */
export function poolTimeoutOptions(env: PostgresEnv = process.env): { statement_timeout?: number; idle_in_transaction_session_timeout?: number } {
  const statement = timeoutMs(env.DB_STATEMENT_TIMEOUT_MS, DEFAULT_STATEMENT_TIMEOUT_MS);
  const idle = timeoutMs(env.DB_IDLE_IN_TRANSACTION_TIMEOUT_MS, DEFAULT_IDLE_IN_TRANSACTION_TIMEOUT_MS);
  return {
    ...(statement > 0 ? { statement_timeout: statement } : {}),
    ...(idle > 0 ? { idle_in_transaction_session_timeout: idle } : {}),
  };
}

export function createPool(connectionString: string, env: PostgresEnv = process.env) {
  return new pg.Pool({ ...postgresClientOptions(connectionString, env), ...poolTimeoutOptions(env), max: 10 });
}

/**
 * Pool for DATABASE_ADMIN_URL. Its callers query tenant tables (tenant_memberships, sessions,
 * audit_events, ...) without opening a tenant transaction, which row-level security only allows
 * for a superuser -- as in Compose. A managed Postgres such as Render gives the owner an
 * ordinary role, where every such query saw zero rows and every login returned 401. This
 * product has one fixed internal tenant, so open each admin connection with it as the session
 * default; withTenant() still overrides it per transaction. The app pool (createPool) is left
 * strict on purpose.
 */
export function createAdminPool(connectionString: string, env: PostgresEnv = process.env) {
  return new pg.Pool({
    ...postgresClientOptions(connectionString, env),
    ...poolTimeoutOptions(env),
    max: 10,
    options: `-c app.tenant_id=${DEFAULT_TENANT_ID}`,
  });
}

/**
 * The worker's admin pool. Background jobs and feeder runs are not request-path work, so they get
 * their own statement timeout: WORKER_DB_STATEMENT_TIMEOUT_MS (default 300000, 0 = off), independent
 * of DB_STATEMENT_TIMEOUT_MS, which governs the API.
 */
export function createWorkerPool(connectionString: string, env: PostgresEnv = process.env) {
  const statementTimeoutMs = timeoutMs(env.WORKER_DB_STATEMENT_TIMEOUT_MS, DEFAULT_WORKER_STATEMENT_TIMEOUT_MS);
  return createAdminPool(connectionString, { ...env, DB_STATEMENT_TIMEOUT_MS: String(statementTimeoutMs) });
}

/**
 * Who a transaction runs for. A bare tenant id (worker, scheduler, tenant-wide jobs) sees the
 * whole tenant. A scope with a userId sees only that user's own, shared and unowned rows,
 * unless seesAll (an administrator). The settings are read by sbe_can_view/edit/manage and by
 * the row-level security policies (db/migrations/055_user_data_access.sql).
 */
export type DataScope = { tenantId: string; userId?: string | null; seesAll?: boolean };
export type TenantScope = string | DataScope;

export function tenantIdOf(scope: TenantScope): string {
  return typeof scope === "string" ? scope : scope.tenantId;
}

/**
 * Runs `fn` inside a single tenant/user-scoped transaction on a checked-out pool client.
 * Rolls back on error without masking the original throw, and destroys the client (`release(true)`)
 * if ROLLBACK itself fails so an aborted-transaction connection can never be returned to the pool.
 */
export async function withTenant<T>(
  pool: pg.Pool,
  scope: TenantScope,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const tenantId = tenantIdOf(scope);
  const userId = typeof scope === "string" ? "" : String(scope.userId || "");
  const seesAll = typeof scope === "string" || !scope.userId ? "" : scope.seesAll ? "true" : "false";
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    // All three are transaction-local (the last argument), so a pooled connection never carries
    // one request's user into the next.
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('app.user_sees_all', $3, true)",
      [tenantId, userId, seesAll]
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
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
