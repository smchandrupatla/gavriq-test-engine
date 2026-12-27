/**
 * Runs the read-only SFS http cases with the worker's own HTTP runner, in this process, against one SFS environment. It
 * is for when the engine cannot run them; the engine run stays the record. Only cases tagged read-only run (on
 * sfs-sandbox: only the sandbox-only write cases), one at a time (every dev session shares one sign-in rate-limit bucket).
 *
 *   npx tsx scripts/sfs-prerun.mts [--env sfs-local] [--match SFS-SMK | --keys K1,K2] [--out results.json]
 */
import fs from 'node:fs';
import { SFS_ALL_CASES } from '../apps/api/src/catalog/sfs-app-cases.js';
import { sfsEnvironments } from '../apps/api/src/catalog/sfs-environments.js';
import { runHttp } from '../apps/worker/src/runners/http.js';

const argv = process.argv.slice(2);
const opt = (k: string) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : undefined);
const env = sfsEnvironments().find((e) => e.key === (opt('env') || 'sfs-local'));
if (!env) throw new Error('unknown --env');
// Writes only on the throwaway API; payment sends never run here.
const safety = env.key === 'sfs-sandbox' ? 'sandbox-only' : 'read-only';
const vars = { ...env.vars, ...Object.fromEntries(Object.entries(env.secretEnv).filter(([, v]) => process.env[v]).map(([k, v]) => [k, process.env[v]!])) };
const cases = SFS_ALL_CASES.filter((c) => c.method === 'http' && c.tags.includes(safety) && (!opt('match') || c.key.startsWith(opt('match')!)) && (!opt('keys') || opt('keys')!.split(',').includes(c.key)));
const results: Array<{ key: string; status: string; message: string; ms: number }> = [];
for (const c of cases) {
  const r = await runHttp({ baseUrl: env.baseUrl, steps: c.steps as any, cleanupSteps: c.cleanupSteps as any, timeoutSeconds: c.timeoutSeconds || 60, vars });
  results.push({ key: c.key, status: r.status, message: r.message.replace(/\s+/g, ' ').slice(0, 240), ms: r.duration_ms });
  console.log(`${r.status.padEnd(7)} ${c.key} ${r.status === 'passed' ? '' : results.at(-1)!.message}`);
}
const n = (s: string) => results.filter((r) => r.status === s).length;
console.log(`\n${cases.length} cases: ${n('passed')} passed, ${n('failed')} failed, ${n('error')} error, ${n('skipped')} skipped`);
if (opt('out')) fs.writeFileSync(opt('out')!, JSON.stringify({ env: env.key, at: new Date().toISOString(), results }, null, 2));
