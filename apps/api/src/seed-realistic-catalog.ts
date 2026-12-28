#!/usr/bin/env tsx
/**
 * Seed the REALISTIC, runnable test catalog and remove the old display-only
 * dummy cases.
 *
 *   - Replaces the 102 `sandbench-seed` display cases (no steps, not really
 *     runnable) with the verified executable catalog in ./catalog/*.
 *   - Registers the Test Engine itself as application #2 with its own
 *     self-test catalogue across the same test types (./catalog/engine-*).
 *   - Creates one environment per deployment, scoped to the application that
 *     runs there; config.vars carry every target URL the cases template
 *     against ({{web}}, {{api}}, {{testhub}}, {{dbviewer}}, {{engine}}).
 *     Targets are written for the host (127.0.0.1); a containerized worker
 *     re-points them at the host gateway. The staging environments are
 *     registered when staging is deployed: Sand Bench by
 *     deploy/staging/deploy.mjs, the engine itself by
 *     deploy/engine-staging/deploy.mjs.
 *   - Removes the placeholder applications (my-app, test-app) so no dummy
 *     content remains in the repository.
 *
 * Idempotent: re-running upserts definitions in place.
 *
 *   --app <key>    seed one application only (its cases, types and environment);
 *                  nothing of any other application is touched
 *   --no-suites    upsert cases only: no suite rows are created and existing
 *                  suite membership is left as it is (for an engine whose
 *                  suites are maintained by hand)
 */
import { pool, query, migrate, withTransaction } from './db/client.js';
import type { PoolClient } from 'pg';
import { SANDBENCH_TYPES } from './catalog/sandbench-cases.js';
import { SANDBENCH_ALL_CASES, SANDBENCH_ALL_SUITES } from './catalog/sandbench-catalog.js';
import { ENGINE_CASES, ENGINE_SUITES, ENGINE_TYPES } from './catalog/engine-cases.js';
import { SFS_ALL_CASES, SFS_ALL_SUITES, SFS_APP_TYPES } from './catalog/sfs-app-cases.js';
import { STANDING_SAFETY, sfsEnvironments } from './catalog/sfs-environments.js';
import { SFS_CASES, SFS_SUITES, SFS_TYPES } from './catalog/sfs-cases.js';
import { RECORD_AND_PLAY_TYPE, recordAndPlaySuite } from './catalog/record-and-play-cases.js';
import type { CaseDef, SuiteDef, TypeMeta } from './catalog/types.js';
import { screenFields, type AppContext } from './catalog/plain-language.js';
import { annotateAppendOnlyCases, autoAttachCleanups, dedicatedAdminPool, dedicatedOperatorPool, operatorLanesFrom, poolDefaults, poolSecretEnvDefaults } from './catalog/user-pool.js';
import { applySandbenchIdentityRules } from './catalog/sandbench-identity.js';
import { keepEdited, type EditableColumn } from './catalog/user-edits.js';

/** ON CONFLICT … DO UPDATE assignments for the catalogue's columns, each guarded by keepEdited. */
const SEED_KEEP_EDITED = ([
  'name', 'description', 'test_type', 'preconditions', 'test_data_ref', 'execution_method', 'steps',
  'expected_results', 'validation_rules', 'timeout_seconds', 'severity', 'priority', 'tags',
  'objective', 'owner_id', 'component', 'environment', 'estimated_duration', 'visibility',
  'automation_link', 'test_data', 'attachments', 'dependencies',
  'flakiness_notes', 'known_workarounds', 'common_failure_causes',
] as EditableColumn[]).map((c) => keepEdited(c))
  // A specified-only case (CaseDef.specifiedOnly) is written as a draft still to be automated; every other case as
  // active and automated. A person's console edit of either column still wins (keepEdited).
  .concat([keepEdited('lifecycle'), keepEdited('automation_status')])
  .join(',\n         ');

// Per application: the environment its cases are written for, where cases
// that need prepared fixtures run, and the team that owns its defects.
const APP_CONTEXT: Record<string, AppContext> = {
  'sand-bench': { appKey: 'sand-bench', defaultEnvironment: 'sand-bench-local', team: 'Sand Bench team' },
  'gavriq-test-engine': { appKey: 'gavriq-test-engine', defaultEnvironment: 'engine-local', fixtureEnvironment: 'engine-staging', team: 'Test Engine team' },
  'gavriq-sfs-enterprise': { appKey: 'gavriq-sfs-enterprise', defaultEnvironment: 'gavriq-sfs-enterprise-local', team: 'SFS team' },
};

// Demo persona defaults are the DOCUMENTED, fictional dev-only identities from
// dev/demo-seed/sand-bench-demo-tenants-users.json (never valid in production).
// A deployment with rotated credentials overrides via secret_env at the worker.
//
// 2026-10-02: Sand Bench collapsed to one hidden internal tenant and removed
// the tenant field from login entirely (see sand-bench-enterprise's
// db/migrations/046_single_tenant_identity.sql and apps/api/src/kernel/config.ts
// DEFAULT_TENANT_ID/DEFAULT_TENANT_SLUG). `tenant` is kept here, set to the one
// real (hidden) tenant's slug, only because SB-DQ-TENANT-PRESENT
// (apps/api/src/catalog/sandbench-cases.ts) still reads it to confirm that row
// exists; no login case uses it any more. `username`/`password` are a real demo
// persona -- login now always requires a password.
// Default single-user identity (legacy, used by cases that still reference
// {{username}}/{{password}} directly). The user pool (pool_user_0..N,
// pool_admin_0..M) is seeded alongside — once Sand Bench side carries the
// matching N pool identities, cases built with userLoginStep(key) / pickUser
// get a distinct slot per case and run safely in parallel. See docs/USER-POOL.md.
// The local stack's own operators: te-worker-user-0 … N-1, created on the local Sand Bench by
// scripts/seed-sandbench-pool.mjs, one per identity lane, so no two cases running at the same time are signed in as
// the same person. SB_LOCAL_POOL_OPERATORS (compose.yaml) says how many were created; unset or 0 means none were, and
// every lane then falls back to the single demo operator below. Their password never comes here: the worker reads it
// from SB_POOL_PASSWORD. See docs/USER-POOL.md ("The pool on the local stack").
const LOCAL_POOL = dedicatedOperatorPool(operatorLanesFrom(process.env.SB_LOCAL_POOL_OPERATORS), 'te-worker-user-', 'SB_POOL_PASSWORD');
const HAS_LOCAL_POOL = Object.keys(LOCAL_POOL.vars).length > 0;
// The local stack's own administrators: te-worker-admin-0 … N-1 (SB_LOCAL_POOL_ADMINS says how many exist). With them the
// workers never sign in as the built-in `admin`, whose account a stale or wrong password would lock against its owner
// (login_throttle acctbo:admin, 2026-12-15). Unset or 0 keeps the built-in admin on every lane.
const LOCAL_ADMIN_POOL = dedicatedAdminPool(operatorLanesFrom(process.env.SB_LOCAL_POOL_ADMINS), 'te-worker-admin-', 'SB_POOL_PASSWORD');
// With a dedicated pool the demo operator is on no lane at all: a lane left on the fallback would share it again.
const LOCAL_POOL_VARS = HAS_LOCAL_POOL
  ? { ...Object.fromEntries(Object.entries(poolDefaults('analyst', 'admin')).filter(([name]) => !name.startsWith('pool_user_'))), ...LOCAL_POOL.vars }
  : poolDefaults('analyst', 'admin');

// Where the local Sand Bench answers on this machine. The defaults are Sand Bench's own ports; SB_LOCAL_WEB_URL and
// SB_LOCAL_API_URL move them when another stack on the same machine already holds 8080 or 8787 (see
// deploy/sandbench-local/README.md). Every reseed writes these into the sand-bench-local environment, so a change made
// only in the database would be undone by the next reseed.
const localUrl = (name: string, fallback: string) => (process.env[name] || fallback).replace(/\/+$/, '');
const HOST_VARS = {
  web: localUrl('SB_LOCAL_WEB_URL', 'http://127.0.0.1:8080'),
  api: localUrl('SB_LOCAL_API_URL', 'http://127.0.0.1:8787'),
  testhub: 'http://127.0.0.1:8091',
  dbviewer: 'http://127.0.0.1:8090',
  appAssist: 'http://127.0.0.1:8103',
  engine: 'http://127.0.0.1:8797',
  // The standalone portals (deploy/portals/deploy.mjs), not Sand Bench's built-in
  // mocks on 8092/8093/8095/8102: the portal suites assert the real desks'
  // answers ({{apiPortal}} etc. in sandbench-portal-cases.ts).
  apiPortal: 'http://127.0.0.1:18093',
  kafkaPortal: 'http://127.0.0.1:8105',
  mqPortal: 'http://127.0.0.1:18092',
  ftpPortal: 'http://127.0.0.1:18102',
  tenant: 'default',
  username: 'analyst',
  // Never stored: the worker resolves it from SB_DEMO_PASSWORD via SECRET_ENV below
  // (TE-COMP-SECRETS-BY-REFERENCE checks this stays empty).
  password: '',
  admin_username: 'admin',
  // One distinct operator per lane when the local pool was created (LOCAL_POOL above); otherwise every lane falls
  // back to the single demo user and cases that overlap still collide.
  ...LOCAL_POOL_VARS,
  ...LOCAL_ADMIN_POOL.vars,
};

// The hosted Sand Bench on Render. The engine and its workers stay in the local Docker; selecting this environment
// only changes the target. The local-only desks (portals, Kafka console) do not exist there, so cases that need them
// report an unresolved variable instead of a connection error.
const RENDER_VARS = {
  web: 'https://sandbench-web.onrender.com',
  api: 'https://sandbench-api.onrender.com',
  testhub: 'https://sandbench-testhub.onrender.com',
  dbviewer: 'https://sandbench-dbviewer.onrender.com',
  appAssist: 'https://sandbench-app-assist.onrender.com',
  engine: 'http://127.0.0.1:8797',
  tenant: 'default',
  username: 'analyst',
  password: '',
  admin_username: 'admin',
  ...poolDefaults('analyst', 'admin'),
};

// Render's free instances sleep when idle, so a run on this environment starts with a wake-up and health gate
// (apps/worker/src/env-gate.ts): health check, wake up, health check; 3 attempts, 30 seconds apart; then the run is
// stopped with a labelled reason. The three applications that must answer are the ones the cases cannot run without.
// (The DB viewer and test hub are suspended on Render; add them here when they are resumed.)
const RENDER_WAKE_UP = {
  attempts: 3,
  gap_seconds: 30,
  request_timeout_seconds: 90,
  targets: [
    { name: 'Sand Bench web', url: 'https://sandbench-web.onrender.com/' },
    { name: 'Sand Bench API', url: 'https://sandbench-api.onrender.com/health' },
    { name: 'Sand Bench App Assist', url: 'https://sandbench-app-assist.onrender.com/' },
  ],
};

// Duplicates of sand-bench-local from before the worker re-pointed loopback
// targets itself. Retired, not deleted: past executions still reference them.
const RETIRED_ENVIRONMENTS = ['sand-bench-container', 'local-dev'];

const SECRET_ENV = {
  password: 'SB_DEMO_PASSWORD',
  admin_password: 'SB_DEMO_ADMIN_PASSWORD',
  ...poolSecretEnvDefaults('SB_DEMO_PASSWORD', 'SB_DEMO_ADMIN_PASSWORD'),
};

// The local environments read each lane's password from the pool's own variable when the pool exists.
const HOST_SECRET_ENV = {
  ...(HAS_LOCAL_POOL
    ? { ...Object.fromEntries(Object.entries(SECRET_ENV).filter(([name]) => !name.startsWith('pool_pass_'))), ...LOCAL_POOL.secretEnv }
    : SECRET_ENV),
  ...LOCAL_ADMIN_POOL.secretEnv,
};

const SAFETY = {
  functional_smoke: 'allowed',
  read_only_api: 'allowed',
  write_api: 'allowed',
  load: 'allowed',
  stress: 'approval_required',
  soak: 'allowed',
  chaos: 'allowed',
  destructive_db: 'prohibited',
  security_scan: 'allowed',
};

// GAVRIQ SFS Enterprise (targets/gavriq-sfs-enterprise/target.json). Two development environments, no production:
// SFS dev sign-in (AD-28) answers only in the dev class. Ports are the defaults of infra/deploy/platform-compose.yaml
// (platform-api 8080, web 8088, App Assist 8787), all on 127.0.0.1; SFS_LOCAL_*_URL move them when another stack on
// the machine already holds a port (the Sand Bench local stack also uses 8080 and 8787). The demo persona names are
// SFS's published dev roster (services/platform-api/routes_dev_login.go); the demo password and the intake machine
// key are never stored: the worker reads them from SFS_DEV_PASSWORD and SFS_INTAKE_API_KEY.
const SFS_COMMON_VARS = {
  sfs_maker: 'admin', sfs_checker: 'checker', sfs_analyst: 'analyst', sfs_auditor: 'auditor',
  sfs_password: '', sfs_intake_key: '',
  engine: 'http://127.0.0.1:8797',
  // The desks (deploy/portals/deploy.mjs); the event framework's receivers (ST-EVT-21) are specified against them.
  apiPortal: 'http://127.0.0.1:18093', kafkaPortal: 'http://127.0.0.1:8105', mqPortal: 'http://127.0.0.1:18092', ftpPortal: 'http://127.0.0.1:18102',
  // The SFS MQ inbound queue the MQ desk puts test payments on (SFS_MQ_INBOUND_QUEUE), and the webhook sink a
  // case-owned subscription names (webhook:<SFS_EVENTS_WEBHOOK_NAME>).
  mq_inbound_queue: 'SFS.SCREENING.IN', evt_webhook_sink: 'webhook:api-desk',
};
const SFS_LOCAL_VARS = {
  ...SFS_COMMON_VARS,
  api: localUrl('SFS_LOCAL_API_URL', 'http://127.0.0.1:8080'),
  web: localUrl('SFS_LOCAL_WEB_URL', 'http://127.0.0.1:8088'),
  appAssist: localUrl('SFS_LOCAL_APP_ASSIST_URL', 'http://127.0.0.1:8787'),
  // No broker in the local deploy: the Kafka cases skip on their connector precondition before this is used.
  kafkaRest: '',
};
// infra/integration/sandbench (stack.mjs up): the same SFS ports, plus the middleware Sand Bench drives (README there).
const SFS_INTEGRATION_VARS = {
  ...SFS_COMMON_VARS,
  api: localUrl('SFS_INTEGRATION_API_URL', 'http://127.0.0.1:8080'),
  web: localUrl('SFS_INTEGRATION_WEB_URL', 'http://127.0.0.1:8088'),
  appAssist: localUrl('SFS_INTEGRATION_APP_ASSIST_URL', 'http://127.0.0.1:8787'),
  kafkaRest: localUrl('SFS_INTEGRATION_KAFKA_REST_URL', 'http://127.0.0.1:38082'),
};
const SFS_SECRET_ENV = { sfs_password: 'SFS_DEV_PASSWORD', sfs_intake_key: 'SFS_INTAKE_API_KEY' };

const APPLICATIONS = ['sand-bench', 'gavriq-test-engine', 'gavriq-sfs-enterprise'];
const argv = process.argv.slice(2);
const ONLY_APP = argv.includes('--app') ? argv[argv.indexOf('--app') + 1] : undefined;
const WITH_SUITES = !argv.includes('--no-suites');
const wanted = (appKey: string) => !ONLY_APP || ONLY_APP === appKey;

async function upsertApplication(key: string, name: string, description: string, types: TypeMeta[], suites: SuiteDef[], cases: CaseDef[]) {
  // Auto-tag cases that write only to append-only audit/event endpoints: the
  // atomic contract has nothing to clean up for them, so they get a
  // no-cleanup-endpoint atomicityNote (idempotent — skips cases already
  // annotated by the author).
  annotateAppendOnlyCases(cases);
  // Auto-attach cleanup steps for well-known creation endpoints (runs, users,
  // definitions, workers, message-types, drafts) whose POSTs don't already
  // save the created id. Keeps authors from having to repeat the save+DELETE
  // boilerplate for every case touching the same route.
  autoAttachCleanups(cases);
  // Sand Bench sign-in rules (catalog/sandbench-identity.ts): one shared
  // administrator session per worker, deliberate sign-in failures sent from a
  // made-up client address, and the operator's failure count restored afterwards.
  if (key === 'sand-bench') applySandbenchIdentityRules(cases);
  const counts = new Map<string, number>();
  for (const c of cases) {
    const suite = suites.find((s) => s.key === c.suiteKey);
    if (suite) counts.set(suite.typeKey, (counts.get(suite.typeKey) || 0) + 1);
  }
  const meta = {
    sandbench_types: types.map((t) => ({
      key: t.key, label: t.label, subtitle: t.subtitle, category: t.category,
      suiteCount: WITH_SUITES ? suites.filter((s) => s.typeKey === t.key).length : 0,
      caseCount: counts.get(t.key) || 0,
    })),
  };
  const { rows } = await query(
    `INSERT INTO applications (key, name, description, status, metadata)
     VALUES ($1, $2, $3, 'active', $4::jsonb)
     ON CONFLICT (key) DO UPDATE SET
       name = EXCLUDED.name, description = EXCLUDED.description,
       metadata = applications.metadata || EXCLUDED.metadata, updated_at = now()
     RETURNING id`,
    [key, name, description, JSON.stringify(meta)]
  );
  return rows[0]!.id as string;
}

async function upsertEnvironment(key: string, name: string, envType: string, baseUrl: string, vars: Record<string, string>, applications: string[], extraConfig: Record<string, unknown> = {}, safety: Record<string, string> = SAFETY) {
  await query(
    // config is merged so keys the seed does not own (e.g. deployment) survive a reseed.
    `INSERT INTO environments (key, name, env_type, base_url, config, safety_policy, status)
     VALUES ($1, $2, $3::environment_type, $4, $5::jsonb, $6::jsonb, 'active')
     ON CONFLICT (key) DO UPDATE SET
       name = EXCLUDED.name, env_type = EXCLUDED.env_type, base_url = EXCLUDED.base_url,
       config = environments.config || EXCLUDED.config,
       safety_policy = EXCLUDED.safety_policy, status = 'active', updated_at = now()`,
    [key, name, envType, baseUrl, JSON.stringify({ applications, vars, secret_env: SECRET_ENV, ...extraConfig }), JSON.stringify(safety)]
  );
  console.log('Environment:', key, '→', baseUrl);
}

async function seedSuitesAndCases(appId: string, appKey: string, suites: SuiteDef[], cases: CaseDef[]) {
  // Publish case definitions and suite membership together. Thousands of
  // individual commits are slow and expose a partially refreshed catalog.
  return withTransaction(client => writeSuitesAndCases(client, appId, appKey, suites, cases));
}

async function writeSuitesAndCases(client: PoolClient, appId: string, appKey: string, suites: SuiteDef[], cases: CaseDef[]) {
  const query = (text: string, params?: unknown[]) => client.query(text, params);
  const ctx = APP_CONTEXT[appKey]!;
  const suiteIds = new Map<string, string>();
  for (const s of WITH_SUITES ? suites : []) {
    const { rows } = await query(
      `INSERT INTO test_suites (key, name, description, application_id, suite_type, created_by)
       VALUES ($1, $2, $3, $4, $5, 'realistic-catalog')
       ON CONFLICT (application_id, key) DO UPDATE SET
         name = EXCLUDED.name, description = EXCLUDED.description,
         suite_type = EXCLUDED.suite_type, updated_at = now()
       RETURNING id`,
      [s.key, s.name, s.description, appId, s.typeKey]
    );
    suiteIds.set(s.key, rows[0]!.id);
  }

  // Prune orphan cases: anything that was previously seeded by this script into
  // this application but is no longer in the catalog (renamed, removed, split)
  // is archived so it stops polluting suite case counts and run-group verdicts.
  if (WITH_SUITES && cases.length) {
    const liveKeys = cases.map((c) => c.key);
    const { rowCount } = await query(
      `UPDATE test_cases SET lifecycle = 'archived', updated_at = now(), updated_by = 'realistic-catalog-prune'
       WHERE application_id = $1 AND created_by = 'realistic-catalog'
         AND lifecycle IN ('active', 'draft') AND NOT (key = ANY($2::text[]))`,
      [appId, liveKeys]
    );
    if (rowCount) console.log(`[seed] pruned ${rowCount} orphan ${appKey} cases to archived (no longer in catalog)`);
    await query(
      `DELETE FROM test_case_suites tcs
       USING test_cases tc
       WHERE tcs.test_case_id = tc.id AND tc.application_id = $1 AND tc.lifecycle <> 'active'`,
      [appId]
    );
  }

  const batch: Array<{ key: string; params: unknown[]; suiteId?: string; sortOrder: number }> = [];
  const valueRow = `(
         $1,$2,$3,$4,$5::test_type,'system',
         $6,$7,$8,$9::jsonb,$10,
         $11::jsonb,$12,$13::severity,$14::priority,$15,
         $32::automation_status,$33::test_lifecycle,'realistic-catalog','realistic-catalog',$16::jsonb,
         $17,$18,$19,$20,$21,$22,
         $23,$24,$25::jsonb,$26::jsonb,
         $27,$28,$29,$30,$31,$34
       )`;
  async function flushCases() {
    if (!batch.length) return;
    const { rows } = await query(
      `INSERT INTO test_cases (
         key, name, description, application_id, test_type, test_level,
         preconditions, test_data_ref, execution_method, steps, expected_results,
         validation_rules, timeout_seconds, severity, priority, tags,
         automation_status, lifecycle, author_id, created_by, environment_requirements,
         objective, owner_id, component, environment, estimated_duration, visibility,
         automation_link, test_data, attachments, dependencies,
         flakiness_notes, known_workarounds, common_failure_causes, triage_status, assignee, linked_issue_url
       ) VALUES ${batch.map((item, index) => valueRow.replace(/\$(\d+)/g, (_, n) => `$${index * item.params.length + Number(n)}`)).join(",")}
       ON CONFLICT (key) DO UPDATE SET
         application_id = EXCLUDED.application_id,
         -- Every screen/executable field keeps a person's console edit
         -- (test_cases.user_edited_fields, catalog/user-edits.ts); the rest
         -- follows the catalogue. A case a person removed stays removed.
         ${SEED_KEEP_EDITED},
         -- triage is operator state: the catalog only sets it while nobody has touched it
         triage_status = CASE WHEN test_cases.triage_status = 'None' THEN EXCLUDED.triage_status ELSE test_cases.triage_status END,
         assignee = COALESCE(test_cases.assignee, EXCLUDED.assignee),
         -- the issue a person linked stays linked; the catalogue only fills an empty one
         linked_issue_url = COALESCE(test_cases.linked_issue_url, EXCLUDED.linked_issue_url),
         updated_at = now(), updated_by = 'realistic-catalog'
       RETURNING id, key, lifecycle::text AS lifecycle`,
      batch.flatMap(item => item.params)
    );
    if (WITH_SUITES) {
      const byKey = new Map(batch.map(item => [item.key, item]));
      const ids = rows.map(row => row.id);
      // A case a person removed in the console keeps no suite membership.
      const members = rows.filter(row => row.lifecycle !== 'archived' && row.lifecycle !== 'deprecated');
      await query(`DELETE FROM test_case_suites WHERE test_case_id = ANY($1::uuid[])`, [ids]);
      await query(
        `INSERT INTO test_case_suites (test_case_id, test_suite_id, sort_order)
         SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::int[]) ON CONFLICT DO NOTHING`,
        [members.map(row => row.id), members.map(row => byKey.get(row.key)!.suiteId), members.map(row => byKey.get(row.key)!.sortOrder)]
      );
    }
    batch.length = 0;
  }

  let n = 0;
  for (const c of cases) {
    const suiteId = suiteIds.get(c.suiteKey);
    const suite = suites.find((s) => s.key === c.suiteKey);
    if (!suite || (WITH_SUITES && !suiteId)) throw new Error(`Case ${c.key} references unknown suite ${c.suiteKey}`);
    const validationRules = {
      ...(c.validationRules || {}),
      ...(c.cleanupSteps?.length ? { cleanup_steps: c.cleanupSteps } : {}),
      ...(c.cleanupTimeoutSeconds ? { cleanup_timeout_seconds: c.cleanupTimeoutSeconds } : {}),
      // The worker's pre-flight shape check at `apps/worker/src/worker.ts`
      // reads this field to let `reads-baseline` / `no-cleanup-endpoint` cases
      // bypass the var-resolution gate.
      ...(c.atomicityNote ? { atomicity_note: c.atomicityNote } : {}),
      // Specified, not executable: what the case waits for, shown with it (CaseDef.specifiedOnly).
      ...(c.specifiedOnly ? { specified_only: c.specifiedOnly } : {}),
      data_profile: c.dataProfile,
    };
    // The Test cases screen representation: objective, plain-language steps
    // (what is done / what should happen / data used), owner, component,
    // environment, duration, links and triage notes. Steps keep their runner
    // fields, so the worker executes exactly what the screen describes.
    const sf = screenFields(c, suite, ctx);
    // Parallel-safe sign-in: steps keep the templates {{username}}/{{password}}/
    // {{token}} and {{admin_username}}/{{admin_password}}/{{adminToken}} as
    // written. Which identity {{username}} is gets decided when the case runs:
    // the engine gives every running execution its own identity lane
    // (routes/executions.ts leaseIdentityLane) and the worker resolves the
    // templates to that lane's pool user. A case key is no longer hashed to a
    // fixed pool slot — two cases with the same slot used to end each other's
    // sessions when they ran together. See docs/USER-POOL.md.
    batch.push({ key: c.key, suiteId, sortOrder: n, params: [
        c.key, c.name, c.description, appId, c.testType,
        sf.preconditions,
        `${c.dataProfile.profile}: ${c.dataProfile.data} (source: ${c.dataProfile.source})`,
        c.method,
        JSON.stringify(sf.steps),
        sf.expected_results,
        JSON.stringify(validationRules),
        c.timeoutSeconds || 60,
        c.severity, c.priority, c.tags,
        JSON.stringify({ suite: suite.key, type: suite.typeKey }),
        sf.objective, sf.owner, sf.component, sf.environment, sf.estimated_duration, sf.visibility,
        sf.automation_link, sf.test_data, JSON.stringify(sf.attachments), JSON.stringify(sf.dependency_ids),
        sf.flakiness_notes, sf.known_workarounds, sf.common_failure_causes, sf.triage_status, sf.assignee,
        c.specifiedOnly ? 'to_be_automated' : 'automated',
        c.specifiedOnly ? 'draft' : 'active',
        c.linkedIssueUrl ?? null,
      ] });
    if (batch.length >= 100) await flushCases();
    n++;
    if (n % 1000 === 0) console.log(`[seed] prepared ${n}/${cases.length} ${appKey} cases (transaction not yet published)`);
  }
  await flushCases();
  return n;
}

async function main() {
  if (ONLY_APP && !APPLICATIONS.includes(ONLY_APP)) {
    throw new Error(`--app must be one of ${APPLICATIONS.join(', ')} (got "${ONLY_APP}")`);
  }
  // A reseed the running server asks for (an applied fix) skips the migration: the server ran it at start-up, and its
  // ALTER TABLE locks, taken on every applied fix, deadlocked the workers' claims (2026-12-24).
  if (process.env.SEED_SKIP_MIGRATE !== '1') await migrate();

  if (!ONLY_APP) {
    // 1) Remove the display-only dummy catalog (cases + their suites).
    const delCases = await query(
      `DELETE FROM test_cases WHERE created_by = 'sandbench-seed' RETURNING key`
    );
    const delSuites = await query(
      `DELETE FROM test_suites WHERE created_by = 'sandbench-seed' RETURNING key`
    );
    console.log(`Removed dummy display catalog: ${delCases.rowCount} cases, ${delSuites.rowCount} suites`);

    // 2) Remove legacy generic-app flow cases replaced by the new baseline.
    const legacy = await query(
      `DELETE FROM test_cases WHERE key = ANY($1) RETURNING key`,
      [['TC-SB-DASHBOARD-WIDGETS', 'TC-SB-NAV-LOGIN', 'TC-SB-LOGIN-FORM', 'TC-SB-LOGIN-SUBMIT', 'TC-SB-FULL-SMOKE']]
    );
    await query(`DELETE FROM test_suites WHERE key = 'smoke-main-flows'`);
    console.log(`Removed legacy generic-app flows: ${legacy.rowCount} cases`);

    // 3) Remove placeholder applications (their suites/cases cascade).
    const delApps = await query(
      `DELETE FROM applications WHERE key IN ('my-app', 'test-app') RETURNING key`
    );
    console.log(`Removed placeholder applications: ${delApps.rows.map((r: any) => r.key).join(', ') || 'none'}`);

    const retired = await query(
      `UPDATE environments SET status = 'retired', updated_at = now()
       WHERE key = ANY($1) AND status <> 'retired' RETURNING key`,
      [RETIRED_ENVIRONMENTS]
    );
    console.log(`Retired environments: ${retired.rows.map((r: any) => r.key).join(', ') || 'none'}`);
  }

  // 4) Applications, each with the environment it is developed on and its suites + cases.
  const grouping = WITH_SUITES ? 'suites' : 'suite definitions (not applied: --no-suites)';
  if (wanted('sand-bench')) {
    const allSuites = [...SANDBENCH_ALL_SUITES, recordAndPlaySuite('sand-bench')];
    const allCases = SANDBENCH_ALL_CASES;
    const sbId = await upsertApplication(
      'sand-bench', 'Sand Bench',
      'Sand Bench enterprise deployment under test (web console, API, testhub, DB viewer).',
      [...SANDBENCH_TYPES, RECORD_AND_PLAY_TYPE], allSuites, allCases
    );
    await upsertEnvironment('sand-bench-local', 'Sand Bench · local Docker (development)', 'docker', HOST_VARS.web, HOST_VARS, ['sand-bench'], { secret_env: HOST_SECRET_ENV });
    await upsertEnvironment('sand-bench-render', 'Sand Bench · Render (hosted)', 'remote', RENDER_VARS.web, RENDER_VARS, ['sand-bench'], { application_key: 'sand-bench', wake_up: RENDER_WAKE_UP });
    const sbCount = await seedSuitesAndCases(sbId, 'sand-bench', allSuites, allCases);
    console.log(`Seeded ${sbCount} Sand Bench cases across ${allSuites.length} ${grouping}.`);
  }
  if (wanted('gavriq-test-engine')) {
    const engineSuites = [...ENGINE_SUITES, recordAndPlaySuite('gavriq-test-engine')];
    const teId = await upsertApplication(
      'gavriq-test-engine', 'GAVRIQ Test Engine',
      'The test engine itself as an application under test: control-plane API, console, worker protocol, scheduler and evidence store.',
      [...ENGINE_TYPES, RECORD_AND_PLAY_TYPE], engineSuites, ENGINE_CASES
    );
    await upsertEnvironment('engine-local', 'Test Engine · local Docker (development)', 'docker', HOST_VARS.engine, HOST_VARS, ['gavriq-test-engine'], { secret_env: HOST_SECRET_ENV });
    const teCount = await seedSuitesAndCases(teId, 'gavriq-test-engine', engineSuites, ENGINE_CASES);
    console.log(`Seeded ${teCount} Test Engine self-test cases across ${engineSuites.length} ${grouping}.`);
  }
  if (wanted('gavriq-sfs-enterprise')) {
    // One SFS application: the platform cases and the generated contract, persona, console and Sand Bench catalogue
    // (catalog/sfs-app-cases.ts). Their case and suite keys are disjoint (tests/sfs-app-catalog.test.ts).
    const sfsCases = [...SFS_CASES, ...SFS_ALL_CASES];
    const sfsSuites = [...SFS_SUITES, ...SFS_ALL_SUITES, recordAndPlaySuite('gavriq-sfs-enterprise')];
    const sfsTypes = [...SFS_TYPES, ...SFS_APP_TYPES.filter((t) => !SFS_TYPES.some((o) => o.key === t.key))];
    const sfsId = await upsertApplication(
      'gavriq-sfs-enterprise', 'GAVRIQ SFS Enterprise',
      'Sanctions and fraud screening platform under test: platform API (intake over API, Kafka, MQ and FTP; audit; tenancy; access), web console, App Assist and the event framework.',
      [...sfsTypes, RECORD_AND_PLAY_TYPE], sfsSuites, sfsCases
    );
    const sfsConfig = { application_key: 'gavriq-sfs-enterprise', secret_env: SFS_SECRET_ENV };
    // Both point at the standing stack, so they refuse writes like sfs-local (GSFSE-2133).
    await upsertEnvironment('gavriq-sfs-enterprise-local', 'SFS · local Docker (development)', 'docker', SFS_LOCAL_VARS.api, SFS_LOCAL_VARS, ['gavriq-sfs-enterprise'], sfsConfig, STANDING_SAFETY);
    await upsertEnvironment('gavriq-sfs-enterprise-integration', 'SFS · Sand Bench integration (Kafka, MQ, FTP; development)', 'integration', SFS_INTEGRATION_VARS.api, SFS_INTEGRATION_VARS, ['gavriq-sfs-enterprise'], sfsConfig, STANDING_SAFETY);
    // sfs-local, sfs-sbe-preprod, sfs-sandbox and sfs-int-sandbox (catalog/sfs-environments.ts): only the two throwaway ones allow writes.
    for (const e of sfsEnvironments()) {
      await upsertEnvironment(e.key, e.name, e.envType, e.baseUrl, e.vars, ['gavriq-sfs-enterprise'], { application_key: 'gavriq-sfs-enterprise', secret_env: e.secretEnv }, e.safety);
    }
    const sfsCount = await seedSuitesAndCases(sfsId, 'gavriq-sfs-enterprise', sfsSuites, sfsCases);
    const specified = sfsCases.filter((c) => c.specifiedOnly).length;
    console.log(`Seeded ${sfsCount} SFS cases (${sfsCount - specified} executable, ${specified} specified only) across ${sfsSuites.length} ${grouping}.`);
  }
  console.log('Catalog definitions seeded. Live execution results are separate; seeding does not verify the application.');

  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
