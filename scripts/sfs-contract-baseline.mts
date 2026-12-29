#!/usr/bin/env tsx
/**
 * The SFS contract baseline (S-H2 GSFSE-1761, S-D6 GSFSE-1863, EP-49 GSFSE-1732): what the SFS catalogue cases are generated from.
 *
 *   npx tsx scripts/sfs-contract-baseline.mts --sfs-repo <dir>            report what changed
 *   npx tsx scripts/sfs-contract-baseline.mts --sfs-repo <dir> --write    also write the baseline file
 *   npx tsx scripts/sfs-contract-baseline.mts --sfs-repo <dir> --check    exit 1 when the sources moved (drift gate)
 *   ... --check --engine http://127.0.0.1:8797                            also exit 1 when the engine's registered
 *                                                                         sfs cases differ from the catalogue
 *   --ref <git ref>   the SFS commit to read (default origin/main). Files are read with `git show <ref>:<path>`, so a
 *                     shared or dirty SFS checkout is never read from its working tree.
 *
 * It reads, from the SFS repository at that ref:
 *   contracts/platform-api.openapi.json       every operation (method, path, operationId, public or not, x-gavriq-action)
 *   services/platform-api/*.go                which handler serves each route, the action it authorizes, whether a
 *                                             refusal is hidden as 404 (authorizeRecord) and whether the resource is
 *                                             the tenant named by the path
 *   services/platform-api/routes_dev_login.go the dev personas, their roles and their tenant
 *   web/sfs-src/registry.mjs                  the 54 screens (file, title, pattern, native or design preview)
 * and asks SFS's own policy decision for every persona and protected action: it exports services/ at the ref and runs
 * services/authz (DefaultCatalogue, the Cedar bundle generated from it, the SoD rules and the cross-tenant forbid)
 * through a small Go program, the evaluator the dev API is built with (platform-api NewAuthzEvaluator, env dev). Every
 * grant source counts that way, authz.go and each catalogue_*.go alike. Needs Go on PATH (or SFS_GO) and the services
 * module's dependencies (GOMODCACHE or network).
 *
 * It writes apps/api/src/catalog/sfs-contract-baseline.json. catalog/sfs-api-cases.ts builds one contract case per
 * operation and one persona case per protected read; catalog/sfs-gui-cases.ts builds the screen cases.
 *
 * Who may call an operation comes from the code's own policy, never from what a deployment answered: a deployment
 * that answers otherwise fails its case.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface Operation {
  operationId: string;
  method: Method;
  path: string;
  /** public: no sign-in; intake: the machine key (or a user); user: a signed-in person. */
  security: 'public' | 'intake' | 'user';
  /** The action the handler authorizes, or null when it authorizes none (public probes, sign-in). */
  action: string | null;
  /** Dev personas SFS's policy allows for this request (empty when the action is unknown or granted to none of them). */
  allowedPersonas: string[];
  /** How the handler authorizes: plain (a refusal is 403) or record (authorizeRecord: a refusal is hidden as 404). */
  authorize: 'plain' | 'record' | null;
  /** The resource tenant the handler passes: none, the caller's own, or the tenant named by the path. */
  resourceTenant: 'none' | 'own' | 'path';
  /** The status each persona gets for a read of a reference that does not exist: what its persona case expects. */
  personaStatus: Record<string, number>;
}
export interface Persona { username: string; roles: string[] }
/** One policy question: may each persona perform action, with the resource in another tenant or not. */
/** record_base: a record sub-resource's entity record path without /{id} (routes_records.go recordGate), whose read actions
 * the request also needs, any one of them. */
export interface DecisionCheck { action: string; other_tenant: boolean; record_base?: string }
export interface Decision { allowed: boolean; status: number; slug: string }
/** Answers, per check, one decision per persona in order. */
export type Decide = (tenant: string, personas: Persona[], checks: DecisionCheck[]) => Decision[][];
export interface Screen {
  n: number; file: string; title: string; family: string; pattern: string; native: boolean; preview: boolean;
  /** The built page's tab title without the product suffix (web/sfs/screens/<file>), null when the page is not built. */
  pageTitle?: string | null;
}
export interface Baseline {
  source: { repo?: string; ref: string; commit: string };
  operations: Operation[];
  personas: Persona[];
  screens: Screen[];
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

type ParsedOperation = Pick<Operation, 'operationId' | 'method' | 'path' | 'security'> & { declaredAction: string | null };
export function parseOperations(openapiText: string): ParsedOperation[] {
  const spec = JSON.parse(openapiText) as { paths: Record<string, Record<string, any>> };
  const out: ParsedOperation[] = [];
  for (const [p, ops] of Object.entries(spec.paths || {})) {
    for (const [m, op] of Object.entries(ops)) {
      if (!METHODS.includes(m)) continue;
      const sec = op.security as Array<Record<string, unknown>> | undefined;
      const security = Array.isArray(sec) && sec.length === 0 ? 'public'
        : Array.isArray(sec) && sec.some((s) => 'intakeKey' in s) ? 'intake' : 'user';
      out.push({ operationId: String(op.operationId), method: m.toUpperCase() as Method, path: p, security, declaredAction: op['x-gavriq-action'] || null });
    }
  }
  return out;
}

/** "METHOD /path" → handler name, from s.handle(...) and mux.HandleFunc(...) registrations. */
export function parseRoutes(goText: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of goText.matchAll(/(?:\.handle|HandleFunc|\.Handle)\(\s*"(GET|POST|PUT|PATCH|DELETE) ([^"]+)",\s*s\.(\w+)/g)) out.set(`${m[1]} ${m[2]}`, m[3]!);
  return out;
}

export interface HandlerAuth { action: string; authorize: 'plain' | 'record'; resourceTenant: 'none' | 'own' | 'path' }

/**
 * handler name → the first action it authorizes with a literal name, how (authorize or authorizeRecord) and which
 * resource tenant it passes. shortcut: only the first literal call counts and any resource tenant other than "" or
 * the caller's is taken to be the path's; read the handler when a case disagrees.
 */
export function parseHandlerActions(goText: string): Map<string, HandlerAuth> {
  const out = new Map<string, HandlerAuth>();
  for (const body of goText.split(/\nfunc /)) {
    const name = body.match(/^\(s \*Server\) (\w+)\(/)?.[1];
    if (!name) continue;
    const m = body.match(/s\.(authorize|authorizeRecord|authorizeAs)\(\s*w,\s*r,\s*\w+,\s*"([a-z][a-z0-9_]*(?:\.[a-z0-9_-]+)+)"([^)]*)\)/);
    if (!m) continue;
    const rest = m[3]!.split(',').map((a) => a.trim()).filter(Boolean);
    const record = m[1] === 'authorizeRecord' || (m[1] === 'authorizeAs' && rest[2] === 'true');
    const tenantArg = m[1] === 'authorizeRecord' ? '""' : rest[0] ?? '""';
    out.set(name, { action: m[2]!, authorize: record ? 'record' : 'plain', resourceTenant: tenantArg === '""' ? 'none' : /\.Tenant$/.test(tenantArg) ? 'own' : 'path' });
  }
  return out;
}

/** The tenant every dev persona signs in to (const devTenant). */
export function parseDevTenant(goText: string): string {
  return goText.match(/const devTenant\s*=\s*"([^"]+)"/)?.[1] || '';
}

export function parsePersonas(goText: string): Persona[] {
  const table = goText.slice(goText.indexOf('var devPersonas'));
  return [...table.matchAll(/username:\s*"([^"]+)"[\s\S]*?roles:\s*\[\]string\{([^}]*)\}/g)]
    .map((m) => ({ username: m[1]!, roles: [...m[2]!.matchAll(/"([^"]+)"/g)].map((r) => r[1]!) }));
}

export function parseScreens(registryText: string): Screen[] {
  const nativeBlock = registryText.slice(registryText.indexOf('const NATIVE'));
  const native = new Map<number, boolean>();
  for (const m of nativeBlock.matchAll(/\n\s{2}(\d+):\s*\{([^\n]*)/g)) native.set(Number(m[1]), /preview:\s*true/.test(m[2]!));
  return [...registryText.matchAll(/\{ n: (\d+), file: '([^']+)', title: "([^"]*)", family: '(\w+)', pattern: '(\w+)'[^}\n]*\}/g)]
    .map((m) => ({ n: Number(m[1]), file: m[2]!, title: m[3]!, family: m[4]!, pattern: m[5]!, native: native.has(Number(m[1])) && !native.get(Number(m[1])), preview: native.get(Number(m[1])) === true }));
}

export function buildBaseline(src: { openapi: string; goSources: string[]; personas: string; registry: string; builtPages?: Record<string, string | null>; source: Baseline['source']; decide: Decide }): Baseline {
  const go = src.goSources.join('\n');
  const routes = parseRoutes(go);
  const handlerAuth = parseHandlerActions(go);
  const personas = parsePersonas(src.personas);
  const tenant = parseDevTenant(src.personas);
  const parsed = parseOperations(src.openapi).map(({ declaredAction, ...o }) => {
    if (o.security === 'public') return { ...o, auth: null };
    const handler = routes.get(`${o.method} ${o.path}`);
    // A handler that names its action wins; otherwise the contract's x-gavriq-action (event admin routes, handlers
    // that take the action as a parameter), authorized plainly in the caller's tenant (routes_events.go eventsGuard).
    const auth: HandlerAuth | null = (handler && handlerAuth.get(handler)) || (declaredAction ? { action: declaredAction, authorize: 'plain', resourceTenant: 'none' } : null);
    return { ...o, auth };
  });
  const checks = parsed.filter((o) => o.auth).map((o): DecisionCheck => {
    const base = o.auth!.action.startsWith('record.') ? o.path.match(/^(.+)\/\{id\}\/(?:history|notes|attachments|versions)(?:\/|$)/)?.[1] : undefined;
    return { action: o.auth!.action, other_tenant: o.auth!.resourceTenant === 'path', ...(base ? { record_base: base } : {}) };
  });
  const answers = checks.length ? src.decide(tenant, personas, checks) : [];
  let i = 0;
  const operations: Operation[] = parsed.map(({ auth, ...o }) => {
    if (!auth) return { ...o, action: null, allowedPersonas: [], authorize: null, resourceTenant: 'none', personaStatus: {} };
    const row = answers[i++]!;
    const personaStatus: Record<string, number> = {};
    personas.forEach((p, j) => {
      const d = row[j]!;
      // Allowed: the probe's reference does not exist (404) or the list answers (200). Refused: authorizeRecord hides a
      // policy refusal as not found (server.go authorizeAs hideForbidden); otherwise SFS's own status.
      personaStatus[p.username] = d.allowed ? (o.path.includes('{') ? 404 : 200)
        : auth.authorize === 'record' && (d.slug || 'forbidden') === 'forbidden' ? 404 : d.status;
    });
    return { ...o, action: auth.action, allowedPersonas: personas.filter((_, j) => row[j]!.allowed).map((p) => p.username), authorize: auth.authorize, resourceTenant: auth.resourceTenant, personaStatus };
  });
  const screens = parseScreens(src.registry).map((sc) => {
    if (!src.builtPages) return sc;
    const html = src.builtPages[sc.file];
    const title = html?.match(/<title>([^<]*)<\/title>/)?.[1]?.replace(/\s*·\s*SFS Enterprise\s*$/, '').trim();
    return { ...sc, pageTitle: title || null };
  });
  return { source: src.source, operations, personas, screens };
}

/** What moved between two baselines; the commit they were read from is not a change. */
export function diffBaseline(was: Baseline, now: Baseline): string[] {
  const out: string[] = [];
  const byId = (b: Baseline) => new Map(b.operations.map((o) => [o.operationId, o]));
  const a = byId(was), b = byId(now);
  for (const [id, o] of b) if (!a.has(id)) out.push(`operation added: ${o.method} ${o.path} ${id}`);
  for (const [id, o] of a) if (!b.has(id)) out.push(`operation removed: ${o.method} ${o.path} ${id}`);
  for (const [id, o] of a) {
    const n = b.get(id);
    if (!n) continue;
    const changed = (Object.keys(o) as Array<keyof Operation>).filter((k) => JSON.stringify(o[k]) !== JSON.stringify(n[k]));
    if (changed.length) out.push(`operation changed: ${id} (${changed.join(', ')})`);
  }
  if (JSON.stringify(was.personas) !== JSON.stringify(now.personas)) out.push('personas changed');
  const files = (bl: Baseline) => new Map(bl.screens.map((s) => [s.file, s]));
  const sa = files(was), sb = files(now);
  for (const f of sb.keys()) if (!sa.has(f)) out.push(`screen added: ${f}`);
  for (const f of sa.keys()) if (!sb.has(f)) out.push(`screen removed: ${f}`);
  for (const [f, s] of sa) if (sb.has(f) && JSON.stringify(s) !== JSON.stringify(sb.get(f))) out.push(`screen changed: ${f}`);
  return out;
}

/** Catalogue keys against the engine's registered rows: what is missing there and what it holds that is gone here. */
export function registrationGaps(catalogKeys: string[], engineRows: Array<{ key: string; lifecycle: string }>): string[] {
  const active = new Set(engineRows.filter((r) => r.lifecycle === 'active').map((r) => r.key));
  const known = new Set(catalogKeys);
  return [
    ...catalogKeys.filter((k) => !active.has(k)).map((k) => `not registered: ${k}`),
    ...[...active].filter((k) => !known.has(k)).map((k) => `registered but not in the catalogue: ${k}`),
  ];
}

// ---- command line ---------------------------------------------------------------------------------------------------

const here = path.dirname(fileURLToPath(import.meta.url));
export const BASELINE_FILE = path.resolve(here, '..', 'apps/api/src/catalog/sfs-contract-baseline.json');

function readSources(repo: string, ref: string) {
  const git = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const show = (p: string) => git('show', `${ref}:${p}`);
  const goFiles = git('ls-tree', '--name-only', ref, 'services/platform-api/').split('\n')
    .filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'));
  return {
    openapi: show('contracts/platform-api.openapi.json'),
    goSources: goFiles.map(show),
    personas: show('services/platform-api/routes_dev_login.go'),
    registry: show('web/sfs-src/registry.mjs'),
    builtPages: Object.fromEntries(git('ls-tree', '--name-only', ref, 'web/sfs/screens/').split('\n').filter((f) => /\/s\d\d-[^/]+\.html$/.test(f)).map((f) => [path.posix.basename(f), show(f)])),
    source: { repo: 'gavriqlabsglobal/gavriq-sfs-enterprise', ref, commit: git('rev-parse', ref).trim() },
    decide: goDecide(repo, ref),
  };
}

/** The policy program run against the exported services module: one Pipeline decision per persona and check. */
const ORACLE_GO = `package main

import (
	"encoding/json"
	"os"
	"strings"

	"github.com/gavriqlabsglobal/gavriq-sfs-enterprise/services/authz"
	"github.com/gavriqlabsglobal/gavriq-sfs-enterprise/services/console"
)

type persona struct {
	Username string   \`json:"username"\`
	Roles    []string \`json:"roles"\`
}
type check struct {
	Action      string \`json:"action"\`
	OtherTenant bool   \`json:"other_tenant"\`
	RecordBase  string \`json:"record_base"\`
}
type out struct {
	Allowed bool   \`json:"allowed"\`
	Status  int    \`json:"status"\`
	Slug    string \`json:"slug"\`
}

func main() {
	var q struct {
		Tenant   string    \`json:"tenant"\`
		Personas []persona \`json:"personas"\`
		Checks   []check   \`json:"checks"\`
	}
	if err := json.NewDecoder(os.Stdin).Decode(&q); err != nil {
		panic(err)
	}
	// The dev API's evaluator (platform-api NewAuthzEvaluator for env dev): no paper role matrix.
	pl := authz.Pipeline{Evaluator: authz.NewEvaluator(authz.DefaultCatalogue(), authz.DefaultSoDRules()), Audit: func(authz.TraceRecord) error { return nil }}
	// A record sub-resource also needs one of its entity's read actions (platform-api recordGate, authorizeAny).
	readActions := map[string][]string{}
	for _, e := range console.Registry() {
		if e.Record != nil {
			readActions[strings.TrimSuffix(e.Record.Path, "/{id}")] = e.ReadActions
		}
	}
	res := make([][]out, len(q.Checks))
	for i, c := range q.Checks {
		rt := ""
		if c.OtherTenant {
			rt = "te-other-tenant"
		}
		for _, p := range q.Personas {
			run := func(action string) authz.PipelineResult {
				return pl.Run(authz.PipelineRequest{EdgeOK: true, TokenOK: true, SessionOK: true, Action: action, Channel: "api",
					Principal: &authz.Principal{ID: "te-" + p.Username, Type: "person", Tenant: q.Tenant, Roles: p.Roles, StepUpVerified: true},
					Resource:  authz.ResourceAttrs{Tenant: rt}, DeviceCompliant: true})
			}
			r := run(c.Action)
			o := out{r.Allowed, r.HTTPStatus, r.ProblemSlug}
			if acts, ok := readActions[c.RecordBase]; ok && c.RecordBase != "" && o.Allowed {
				// authorizeAny: allowed by any read action; otherwise the first one's refusal, or forbidden when there is none.
				o = out{false, 403, "forbidden"}
				for j, a := range acts {
					if ra := run(a); ra.Allowed {
						o = out{true, ra.HTTPStatus, ra.ProblemSlug}
						break
					} else if j == 0 {
						o = out{false, ra.HTTPStatus, ra.ProblemSlug}
					}
				}
			}
			res[i] = append(res[i], o)
		}
	}
	_ = json.NewEncoder(os.Stdout).Encode(res)
}
`;

function goDecide(repo: string, ref: string): Decide {
  return (tenant, personas, checks) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sfs-authz-'));
    try {
      const tar = execFileSync('git', ['-C', repo, 'archive', '--format=tar', ref, 'services'], { maxBuffer: 512 << 20 });
      execFileSync('tar', ['-x', '-f', '-', '-C', dir], { input: tar, maxBuffer: 64 << 20 });
      const services = path.join(dir, 'services');
      mkdirSync(path.join(services, 'cmd', 'te-authz-oracle'), { recursive: true });
      writeFileSync(path.join(services, 'cmd', 'te-authz-oracle', 'main.go'), ORACLE_GO);
      const outText = execFileSync(process.env.SFS_GO || 'go', ['run', './cmd/te-authz-oracle'], {
        cwd: services, input: JSON.stringify({ tenant, personas, checks }), encoding: 'utf8', maxBuffer: 64 << 20,
        env: { ...process.env, CGO_ENABLED: '0', GOFLAGS: '-mod=mod', GOTOOLCHAIN: process.env.GOTOOLCHAIN || 'local' }, timeout: 900_000,
      });
      return JSON.parse(outText) as Decision[][];
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n: string, d?: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
  const repo = opt('sfs-repo', process.env.SFS_REPO);
  const engine = opt('engine');
  const check = args.includes('--check');
  const problems: string[] = [];
  const committed: Baseline | null = existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) : null;

  if (repo) {
    const now = buildBaseline(readSources(repo, opt('ref', 'origin/main')!));
    const drift = committed ? diffBaseline(committed, now) : ['no committed baseline'];
    problems.push(...drift.map((d) => `contract drift: ${d}`));
    console.log(`SFS ${now.source.ref} ${now.source.commit.slice(0, 12)}: ${now.operations.length} operations, ${now.personas.length} personas, ${now.screens.length} screens`);
    if (args.includes('--write')) {
      writeFileSync(BASELINE_FILE, JSON.stringify(now, null, 2) + '\n');
      console.log(`wrote ${path.relative(process.cwd(), BASELINE_FILE)}`);
      problems.length = 0;
    }
  } else if (!engine) {
    console.error('usage: --sfs-repo <dir> [--ref <ref>] [--write | --check] [--engine <url>]');
    process.exit(2);
  }

  if (engine) {
    const { SFS_ALL_CASES } = await import('../apps/api/src/catalog/sfs-app-cases.ts');
    // The application also holds the platform cases of catalog/sfs-cases.ts; specified-only ones are drafts, never active.
    const { SFS_CASES } = await import('../apps/api/src/catalog/sfs-cases.ts');
    const catalogue = [...SFS_ALL_CASES, ...SFS_CASES.filter((c) => !c.specifiedOnly)].map((c) => c.key);
    const res = await fetch(`${engine.replace(/\/$/, '')}/api/v1/test-cases?application_key=gavriq-sfs-enterprise&include_archived=1&limit=50000`, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`engine answered ${res.status}`);
    const rows = ((await res.json()) as { data: Array<{ key: string; lifecycle: string }> }).data;
    const gaps = registrationGaps(catalogue, rows);
    console.log(`engine: ${rows.filter((r) => r.lifecycle === 'active').length} active SFS cases, catalogue: ${catalogue.length}`);
    problems.push(...gaps);
  }

  for (const p of problems.slice(0, 200)) console.log(`  ${p}`);
  if (problems.length > 200) console.log(`  ... and ${problems.length - 200} more`);
  if (check && problems.length) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err); process.exit(2); });
}
