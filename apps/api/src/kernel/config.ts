import { errors } from "./errors.ts";

// The product has no tenant concept; the schema still does (every domain table's RLS
// depends on a tenant_id). Every user and every withTenant() call resolves to this one
// fixed, hidden tenant -- the collapse-to-single-tenant approach that let the login/
// user-management rewrite skip the ~119 other backend files that read tenantId.
export const DEFAULT_TENANT_ID = "tenant_default";
export const DEFAULT_TENANT_SLUG = "default";

/** The closed set of ENVIRONMENT_CLASSIFICATION values (KAN-2496). */
const ENVIRONMENT_CLASSIFICATIONS = ["development", "test", "demo", "uat", "preproduction", "production"] as const;
type EnvironmentClassification = (typeof ENVIRONMENT_CLASSIFICATIONS)[number];

export type AppConfig = {
  role: string;
  port: number;
  logLevel: string;
  classification: EnvironmentClassification;
  allowDemoIdentities: boolean;
  demoForbidden: boolean;
  /** ALLOW_PORTAL_BYPASS=true (KAN-2496): a token carrying portal:true is wildcard admin, in the
   *  development, demo and test classifications only. Off unless set; nothing in this repository
   *  mints such a token, so it exists for tests and a deliberately forged local sandbox. */
  allowPortalBypass: boolean;
  databaseUrl: string;
  databaseAdminUrl: string;
  migrateOnBoot: boolean;
  jwtSecret: string;
  passwordPepper: string;
  aesEncryptionKey: string;
  /** Earlier AES keys (AES_ENCRYPTION_KEY_PREVIOUS, comma-separated) still tried when reading
   *  stored values, so a key can be rotated without making existing rows unreadable. Writes
   *  always use aesEncryptionKey. */
  aesPreviousKeys?: string[];
  /** SBE_TRANSIT_SEED: master seed of the built-in (non-Vault) transit provider. */
  transitSeed?: string;
  /** True when HashiCorp Vault Transit (VAULT_ADDR) replaces the built-in provider. */
  vaultConfigured?: boolean;
  /** SBE_REQUIRE_INBOUND_KEY=true: anonymous integration routes need the inbound key in every
   *  classification, the sandbox ones included. */
  inboundKeyRequired?: boolean;
  /** Shared key an external simulator sends as x-sbe-inbound-key to reach the integration
   *  routes (inbound events, integration descriptor) without a user session. */
  inboundKey?: string;
  tls: {
    enabled: boolean;
    certFile: string;
    keyFile: string;
    caFile: string;
    requireClientCert: boolean;
  };
};

const FORBIDDEN_DEMO = new Set(["uat", "preproduction", "production"]);

/** Published in this repository, so they protect nothing: only development and test may use them (KAN-2425). */
export const DEFAULT_AES_ENCRYPTION_KEY = "dev-only-aes-key-change-me";
export const DEFAULT_TRANSIT_SEED = "sandbench-local-transit-dev-only";

/** Hosted means anything that is not a developer's machine or the automated test stack. */
const LOCAL_CLASSIFICATIONS = new Set(["development", "test"]);

/**
 * ENVIRONMENT_CLASSIFICATION selects which secrets are enforced, whether demo identities may
 * exist and whether the portal bypass can be on, so an unknown value must stop the boot rather
 * than fall through to the most permissive branch ("prod" or "productoin" used to behave as
 * development). Unset or empty keeps the development default; case and surrounding space are
 * ignored.
 */
function parseClassification(raw: string | undefined): EnvironmentClassification {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return "development";
  if ((ENVIRONMENT_CLASSIFICATIONS as readonly string[]).includes(value)) return value as EnvironmentClassification;
  throw new Error(
    `ENVIRONMENT_CLASSIFICATION "${(raw ?? "").trim()}" is not recognised; use one of ${ENVIRONMENT_CLASSIFICATIONS.join(", ")} (leave it unset for development)`
  );
}

function list(value: string | undefined): string[] {
  return (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);
}

/**
 * Whether demo identities -- and the migration-time fixtures that back them (the demo
 * tenants/users/datasets db/migrate.ts seeds) -- may exist in this environment:
 * ALLOW_DEMO_IDENTITIES=true and a classification that is not production-like.
 * development/demo/test all qualify, matching demoForbidden above and
 * simulationAllowed() in modules/delivery.ts, which already treat those three the same
 * way. A pure function of an env dict (not a loaded AppConfig) so a migration script can
 * call it directly, before and without the rest of config loading/validation.
 *
 * KAN-1768: db/migrate.ts used to gate its demo seeding on classification being the
 * literal string "development", so staging (ENVIRONMENT_CLASSIFICATION=test,
 * ALLOW_DEMO_IDENTITIES=true -- deploy/api/compose.override.yml) never got the demo
 * tenant/user its own verify()/seed()/register() steps depend on.
 */
export function demoIdentitiesAllowed(env: NodeJS.Dict<string> = process.env): boolean {
  const classification = parseClassification(env.ENVIRONMENT_CLASSIFICATION);
  return env.ALLOW_DEMO_IDENTITIES === "true" && !FORBIDDEN_DEMO.has(classification);
}

function required(env: NodeJS.Dict<string>, name: string, fallback: string): string {
  const value = env[name] ?? fallback;
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

export function loadConfig(env: NodeJS.Dict<string> = process.env): AppConfig {
  const classification = parseClassification(env.ENVIRONMENT_CLASSIFICATION);
  const allowDemoIdentities = env.ALLOW_DEMO_IDENTITIES === "true";
  return {
    role: env.APP_ROLE || "api",
    port: Number(env.PORT || 8787),
    logLevel: env.LOG_LEVEL || "info",
    classification,
    allowDemoIdentities,
    demoForbidden: FORBIDDEN_DEMO.has(classification),
    allowPortalBypass: env.ALLOW_PORTAL_BYPASS === "true",
    databaseUrl: env.DATABASE_URL || "",
    databaseAdminUrl: env.DATABASE_ADMIN_URL || env.DATABASE_URL || "",
    migrateOnBoot: (env.MIGRATE_ON_BOOT ?? "true").toLowerCase() !== "false",
    jwtSecret: required(env, "JWT_SECRET", "dev-only-jwt-secret-change-me"),
    passwordPepper: required(env, "PASSWORD_PEPPER", "dev-only-pepper-change-me"),
    aesEncryptionKey: required(env, "AES_ENCRYPTION_KEY", DEFAULT_AES_ENCRYPTION_KEY),
    aesPreviousKeys: list(env.AES_ENCRYPTION_KEY_PREVIOUS),
    transitSeed: env.SBE_TRANSIT_SEED || "",
    vaultConfigured: Boolean(env.VAULT_ADDR || env.SBE_VAULT_ADDR),
    inboundKey: env.SBE_INBOUND_KEY || "",
    inboundKeyRequired: env.SBE_REQUIRE_INBOUND_KEY === "true",
    tls: {
      enabled: env.TLS_ENABLED === "true",
      certFile: env.TLS_CERT_FILE || "",
      keyFile: env.TLS_KEY_FILE || "",
      caFile: env.TLS_CA_FILE || "",
      requireClientCert: env.TLS_REQUIRE_CLIENT_CERT !== "false",
    },
  };
}

/**
 * Which proxies may set X-Forwarded-For for request.ip (Fastify trustProxy). request.ip is what the
 * sign-in and sign-up throttles and the recorded session address use, so it must be the real
 * client, not a proxy. Fastify walks X-Forwarded-For from the right and stops at the first address
 * that is not trusted; that address is request.ip.
 *
 * Default (TRUST_PROXY unset): only loopback and private-network peers are trusted -- the console's
 * nginx and a client's internal load balancer. A request straight from the internet cannot spoof
 * its address. This is right for the local stack and an on-premises install; it is NOT necessarily
 * right behind a public CDN/edge (for example Cloudflare in front of Render): the nearest untrusted
 * address is then the edge's, and every client behind that edge shares one throttle bucket.
 *
 * TRUST_PROXY accepts:
 *   - false                      trust nothing: request.ip is always the socket peer
 *   - true                       trust every hop (only safe when nothing but the proxy can reach the API)
 *   - comma-separated IPs/CIDRs  trust those proxies (and the keywords loopback, linklocal, uniquelocal).
 *                                List the private defaults AND the edge's published ranges to look
 *                                through both the platform proxy and the edge.
 * A hop count (TRUST_PROXY=2) is not supported: Fastify 5 treats a number as "trust nothing" and its
 * address parser reads "2" as the address 0.0.0.2, so the setting would silently do the opposite of what
 * was meant. A bare number is refused here and the API stops at start-up. See docs/release/INSTALL.md.
 */
export function trustProxyFrom(env: NodeJS.Dict<string> = process.env): boolean | string {
  const value = (env.TRUST_PROXY ?? "").trim();
  if (!value) return "loopback,linklocal,uniquelocal,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16";
  if (value === "false") return false;
  if (value === "true") return true;
  if (/^\d+$/.test(value)) {
    throw new Error(`TRUST_PROXY=${value} is not supported: use false, true, or a comma-separated list of proxy addresses/CIDRs (a hop count is not accepted)`);
  }
  return value;
}

export function assertDemoGuard(config: AppConfig): void {
  if (config.allowDemoIdentities && config.demoForbidden) {
    throw errors.demoForbidden(config.classification);
  }
}

const DEV_SECRET_DEFAULTS = new Set([
  "dev-only-jwt-secret-change-me",
  "dev-only-pepper-change-me",
  "dev-only-aes-key-change-me",
  "local-dev-jwt-secret",
]);
const MIN_SECRET_LENGTH = 32;
const DEV_DATABASE_PASSWORDS = new Set(["sandbench", "sandbench_app", "postgres", ""]);

/**
 * Every hosted classification (anything but development and test: demo, uat, preproduction,
 * production) must never boot on the public dev-only fallbacks from loadConfig() (anyone could
 * forge a JWT signed with a secret committed to this repo) or on a secret short enough to
 * brute-force offline from one captured token. KAN-2496: demo was exempt from the JWT secret and
 * pepper check; it is the classification the Render pre-production site and the OCI install run
 * as, so it is not any more. A local demo that must keep the defaults uses development.
 *
 * Every hosted classification (anything but development and test, so demo as well) must also
 * never protect data at rest with the published AES key or transit seed (KAN-2425): the
 * repository would then hold the key to every TOTP seed, stored object and external-system
 * secret in that deployment's database. Development and test keep the defaults so a clone
 * runs with no setup.
 */
export function assertProductionSecrets(config: AppConfig): void {
  if (LOCAL_CLASSIFICATIONS.has(config.classification)) return;
  const where = `when ENVIRONMENT_CLASSIFICATION is ${config.classification}`;
  const weak = (value: string) => DEV_SECRET_DEFAULTS.has(value) || value.length < MIN_SECRET_LENGTH;
  for (const [name, value] of [["JWT_SECRET", config.jwtSecret], ["PASSWORD_PEPPER", config.passwordPepper]] as Array<[string, string]>) {
    if (weak(value)) throw new Error(`${name} must be a unique secret of at least ${MIN_SECRET_LENGTH} characters ${where}`);
  }
  if (weak(config.aesEncryptionKey)) {
    throw new Error(
      `AES_ENCRYPTION_KEY must be a unique secret of at least ${MIN_SECRET_LENGTH} characters ${where}. ` +
        `On an installation that already holds encrypted data, keep reading it by setting AES_ENCRYPTION_KEY_PREVIOUS to the key it was written with ` +
        `(for the published default: ${DEFAULT_AES_ENCRYPTION_KEY}); never replace the key without it.`
    );
  }
  if (!config.vaultConfigured) {
    const seed = config.transitSeed ?? "";
    if (seed === DEFAULT_TRANSIT_SEED || seed.length < MIN_SECRET_LENGTH) {
      throw new Error(
        `SBE_TRANSIT_SEED must be a unique secret of at least ${MIN_SECRET_LENGTH} characters ${where} (or set VAULT_ADDR to use Vault Transit). ` +
          `On an installation that already holds records sealed with the built-in provider, keep reading them by setting SBE_TRANSIT_SEED_PREVIOUS to the seed they were written with ` +
          `(for the published default: ${DEFAULT_TRANSIT_SEED}); never replace the seed without it.`
      );
    }
  }
  if (!config.demoForbidden) return;
  // Migration 001 and the development compose file commit these database passwords.
  for (const [name, url] of [["DATABASE_URL", config.databaseUrl], ["DATABASE_ADMIN_URL", config.databaseAdminUrl]] as const) {
    if (!url) continue;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    const password = decodeURIComponent(parsed.password);
    if (DEV_DATABASE_PASSWORDS.has(password)) {
      throw new Error(`${name} uses a development database password; set a unique one when ENVIRONMENT_CLASSIFICATION is ${config.classification}`);
    }
  }
}

export function isDemoIdentity(idOrSlug: string): boolean {
  return (
    idOrSlug.startsWith("tenant_demo_") ||
    idOrSlug.startsWith("user_demo_") ||
    idOrSlug.endsWith("-demo")
  );
}
