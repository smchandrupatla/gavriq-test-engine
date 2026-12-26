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
 *   contracts/platform-api.openapi.json       every operation (method, path, operationId, public or not)
 *   services/platform-api/*.go                which handler serves each route and which action it authorizes
 *   services/authz/authz.go                   the roles each action is granted to (DefaultCatalogue)
 *   services/platform-api/routes_dev_login.go the dev personas and their roles
 *   web/sfs-src/registry.mjs                  the 54 screens (file, title, pattern, native or design preview)
 * and writes apps/api/src/catalog/sfs-contract-baseline.json. catalog/sfs-api-cases.ts builds one contract case per
 * operation and one persona case per protected read; catalog/sfs-gui-cases.ts builds the screen cases.
 *
 * Who may call an operation comes from the code's own grant table, never from what a deployment answered: a
 * deployment that answers otherwise fails its case.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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
  /** Dev personas whose roles hold the action (empty when the action is unknown or granted to none of them). */
  allowedPersonas: string[];
}
export interface Persona { username: string; roles: string[] }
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

export function parseOperations(openapiText: string): Array<Omit<Operation, 'action' | 'allowedPersonas'>> {
  const spec = JSON.parse(openapiText) as { paths: Record<string, Record<string, any>> };
  const out: Array<Omit<Operation, 'action' | 'allowedPersonas'>> = [];
  for (const [p, ops] of Object.entries(spec.paths || {})) {
    for (const [m, op] of Object.entries(ops)) {
      if (!METHODS.includes(m)) continue;
      const sec = op.security as Array<Record<string, unknown>> | undefined;
      const security = Array.isArray(sec) && sec.length === 0 ? 'public'
        : Array.isArray(sec) && sec.some((s) => 'intakeKey' in s) ? 'intake' : 'user';
      out.push({ operationId: String(op.operationId), method: m.toUpperCase() as Method, path: p, security });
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

/** handler name → the first action it authorizes. */
export function parseHandlerActions(goText: string): Map<string, string> {
  const out = new Map<string, string>();
  const funcs = goText.split(/\nfunc /);
  for (const body of funcs) {
    const name = body.match(/^\(s \*Server\) (\w+)\(/)?.[1];
    if (!name) continue;
    const action = body.match(/\.authorize\w*\([^"\n]*"([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)"/)?.[1];
    if (action) out.set(name, action);
  }
  return out;
}

/** action → roles, from the DefaultCatalogue entries of services/authz/authz.go. */
export function parseActionRoles(goText: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const heads = [...goText.matchAll(/"([a-z][a-z0-9_.]+)":\s*\{\s*\n\s*Name:\s*"([^"]+)"/g)];
  heads.forEach((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1]!.index! : goText.length;
    const block = goText.slice(h.index!, end);
    const roles = block.match(/\bRoles:\s*\[\]string\{([^}]*)\}/)?.[1];
    if (roles !== undefined) out.set(h[1]!, [...roles.matchAll(/"([^"]+)"/g)].map((r) => r[1]!));
  });
  return out;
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
  return [...registryText.matchAll(/\{ n: (\d+), file: '([^']+)', title: "([^"]*)", family: '(\w+)', pattern: '(\w+)' \}/g)]
    .map((m) => ({ n: Number(m[1]), file: m[2]!, title: m[3]!, family: m[4]!, pattern: m[5]!, native: native.has(Number(m[1])) && !native.get(Number(m[1])), preview: native.get(Number(m[1])) === true }));
}

export function buildBaseline(src: { openapi: string; goSources: string[]; authz: string; personas: string; registry: string; builtPages?: Record<string, string | null>; source: Baseline['source'] }): Baseline {
  const go = src.goSources.join('\n');
  const routes = parseRoutes(go);
  const handlerActions = parseHandlerActions(go);
  const roles = parseActionRoles(src.authz);
  const personas = parsePersonas(src.personas);
  const operations = parseOperations(src.openapi).map((o) => {
    const handler = routes.get(`${o.method} ${o.path}`);
    const action = o.security === 'public' ? null : (handler && handlerActions.get(handler)) || null;
    const granted = action ? roles.get(action) || [] : [];
    const allowedPersonas = personas.filter((p) => p.roles.some((r) => granted.includes(r))).map((p) => p.username);
    return { ...o, action, allowedPersonas };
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
    authz: show('services/authz/authz.go'),
    personas: show('services/platform-api/routes_dev_login.go'),
    registry: show('web/sfs-src/registry.mjs'),
    builtPages: Object.fromEntries(git('ls-tree', '--name-only', ref, 'web/sfs/screens/').split('\n').filter((f) => /\/s\d\d-[^/]+\.html$/.test(f)).map((f) => [path.posix.basename(f), show(f)])),
    source: { repo: 'gavriqlabsglobal/gavriq-sfs-enterprise', ref, commit: git('rev-parse', ref).trim() },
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
