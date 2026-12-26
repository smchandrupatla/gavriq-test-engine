/**
 * Registers application `sfs`, its environments, suites and cases through a running engine's API (S-H1 GSFSE-1740,
 * S-H2 GSFSE-1761). It writes what `seed-realistic-catalog.ts --app sfs` writes, for an engine whose database this
 * host cannot reach. It only adds: a row that already exists is left alone (a PUT would mark its fields as edited by a
 * person), so the next database seed adopts every case it created (created_by 'realistic-catalog').
 *
 *   npx tsx scripts/sfs-register.mts --engine http://127.0.0.1:8797 [--dry-run]
 */
import { pathToFileURL } from 'node:url';
import { SFS_ALL_CASES, SFS_ALL_SUITES, SFS_APP_TYPES } from '../apps/api/src/catalog/sfs-app-cases.js';
import { sfsEnvironments } from '../apps/api/src/catalog/sfs-environments.js';
import { screenFields } from '../apps/api/src/catalog/plain-language.js';
import type { CaseDef, SuiteDef } from '../apps/api/src/catalog/types.js';

const CTX = { appKey: 'sfs', defaultEnvironment: 'sfs-local', team: 'SFS team' };
const BY = 'realistic-catalog';

export interface Registration {
  application: Record<string, unknown>;
  environments: Array<Record<string, unknown>>;
  cases: Array<Record<string, unknown>>;
  suites: Array<Record<string, unknown>>;
}

/** The request bodies, shaped like the rows the database seed writes. */
export function buildRegistration(cases: CaseDef[] = SFS_ALL_CASES, suites: SuiteDef[] = SFS_ALL_SUITES): Registration {
  const suiteOf = new Map(suites.map((s) => [s.key, s]));
  const perType = new Map<string, number>();
  for (const c of cases) {
    const t = suiteOf.get(c.suiteKey)?.typeKey;
    if (t) perType.set(t, (perType.get(t) || 0) + 1);
  }
  return {
    application: {
      key: 'sfs', name: 'SFS Enterprise', created_by: BY,
      description: 'GAVRIQ SFS Enterprise (sanctions and fraud screening): platform API, console, App Assist, and its integration with Sand Bench over REST, Kafka, IBM MQ and FTP.',
      metadata: {
        sandbench_types: SFS_APP_TYPES.map((t) => ({
          key: t.key, label: t.label, subtitle: t.subtitle, category: t.category,
          suiteCount: suites.filter((s) => s.typeKey === t.key).length, caseCount: perType.get(t.key) || 0,
        })),
      },
    },
    environments: sfsEnvironments().map((e) => ({
      key: e.key, name: e.name, env_type: e.envType, base_url: e.baseUrl, created_by: BY, safety_policy: e.safety,
      config: { applications: ['sfs'], application_key: 'sfs', vars: e.vars, secret_env: e.secretEnv },
    })),
    cases: cases.map((c) => {
      const suite = suiteOf.get(c.suiteKey);
      if (!suite) throw new Error(`Case ${c.key} references unknown suite ${c.suiteKey}`);
      const sf = screenFields(c, suite, CTX);
      return {
        key: c.key, name: c.name, description: c.description, application_key: 'sfs',
        test_type: c.testType, test_level: 'system', execution_method: c.method, created_by: BY,
        preconditions: sf.preconditions, steps: sf.steps, expected_results: sf.expected_results,
        test_data_ref: `${c.dataProfile.profile}: ${c.dataProfile.data} (source: ${c.dataProfile.source})`,
        validation_rules: {
          ...(c.validationRules || {}),
          ...(c.cleanupSteps?.length ? { cleanup_steps: c.cleanupSteps } : {}),
          ...(c.cleanupTimeoutSeconds ? { cleanup_timeout_seconds: c.cleanupTimeoutSeconds } : {}),
          ...(c.atomicityNote ? { atomicity_note: c.atomicityNote } : {}),
          data_profile: c.dataProfile,
        },
        timeout_seconds: c.timeoutSeconds || 60, severity: c.severity, priority: c.priority, tags: c.tags,
        automation_status: 'automated', lifecycle: 'active',
        environment_requirements: { suite: suite.key, type: suite.typeKey },
        objective: sf.objective, owner: sf.owner, component: sf.component, environment: sf.environment,
        estimated_duration: sf.estimated_duration, visibility: sf.visibility, automation_link: sf.automation_link,
        test_data: sf.test_data, attachments: sf.attachments, dependency_ids: sf.dependency_ids,
        flakiness_notes: sf.flakiness_notes, known_workarounds: sf.known_workarounds, common_failure_causes: sf.common_failure_causes,
      };
    }),
    suites: suites.map((s) => ({
      key: s.key, name: s.name, description: s.description, application_key: 'sfs', suite_type: s.typeKey, created_by: BY,
      case_ids: cases.filter((c) => c.suiteKey === s.key).map((c) => c.key),
    })),
  };
}

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; ok: boolean; json(): Promise<any> }>;

/** Adds what the engine lacks, in dependency order. Returns what it added. */
export async function register(engine: string, reg: Registration, fetcher: Fetch = fetch as unknown as Fetch, dryRun = false) {
  const base = engine.replace(/\/+$/, '');
  // A loaded engine drops connections; a POST that landed before the drop answers 409 on the retry.
  const http: Fetch = async (url, init) => {
    for (let attempt = 1; ; attempt++) {
      try { return await fetcher(url, init); } catch (e) {
        if (attempt >= 5) throw e;
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
  };
  const get = async (path: string) => {
    const r = await http(base + path);
    if (!r.ok) throw new Error(`GET ${path} answered ${r.status}`);
    return ((await r.json()).data || []) as Array<{ key: string }>;
  };
  const post = async (path: string, body: Record<string, unknown>) => {
    if (dryRun) return;
    const r = await http(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (r.status === 409) return; // registered meanwhile
    if (!r.ok) throw new Error(`POST ${path} ${String(body.key)} answered ${r.status}: ${JSON.stringify(await r.json().catch(() => ({})))}`);
  };
  const keys = (rows: Array<{ key: string }>) => new Set(rows.map((r) => r.key));
  const added = { application: 0, environments: 0, cases: 0, suites: 0, memberships: 0 };

  if (!keys(await get('/api/v1/applications')).has('sfs')) { await post('/api/v1/applications', reg.application); added.application = 1; }
  const envs = keys(await get('/api/v1/environments'));
  for (const e of reg.environments) if (!envs.has(e.key as string)) { await post('/api/v1/environments', e); added.environments++; }
  const cases = keys(await get('/api/v1/test-cases?application_key=sfs&include_archived=1&limit=50000'));
  for (const c of reg.cases) if (!cases.has(c.key as string)) { await post('/api/v1/test-cases', c); added.cases++; }
  // Suites go last: their case_ids resolve against the cases just added.
  // A suite that exists but lacks cases the catalogue has since added gets its membership set (suite rows are the catalogue's own).
  const suites = new Map((await get('/api/v1/test-suites?application_key=sfs') as Array<{ key: string; id?: string; case_ids?: string[] }>).map((r) => [r.key, r]));
  for (const s of reg.suites) {
    const have = suites.get(s.key as string);
    if (!have) { await post('/api/v1/test-suites', s); added.suites++; continue; }
    if ((have.case_ids?.length ?? 0) >= (s.case_ids as string[]).length || dryRun) continue;
    const r = await http(`${base}/api/v1/test-suites/${have.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ case_ids: s.case_ids }) });
    if (!r.ok) throw new Error(`PUT suite ${String(s.key)} answered ${r.status}`);
    added.memberships++;
  }
  return added;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const engine = argv.includes('--engine') ? argv[argv.indexOf('--engine') + 1] : undefined;
  if (!engine) { console.error('usage: --engine <url> [--dry-run]'); process.exit(2); }
  const reg = buildRegistration();
  const added = await register(engine, reg, undefined, argv.includes('--dry-run'));
  console.log(`catalogue: ${reg.cases.length} cases, ${reg.suites.length} suites, ${reg.environments.length} environments; added: ${JSON.stringify(added)}`);
}
