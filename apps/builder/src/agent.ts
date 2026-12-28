#!/usr/bin/env tsx
/**
 * Builder: the worker that fixes application code and takes Jira tasks (docs/APP-WORK.md). It runs on the host, where git
 * and the `claude` command are signed in, and does what config/app-work.json and the engine allow. With every application
 * switched off there, it finds nothing and changes nothing.
 *
 *   npm run start:builder            keep working
 *   npm run start:builder -- --once  one piece of work, then stop
 *
 *   TEST_ENGINE_API (default http://127.0.0.1:8797), WORKER_API_KEY, BUILDER_ID (default builder-<hostname>), BUILDER_POLL_MS (15000)
 *   WORK_RUNS_PER_HOUR (4)   the most pieces of work started in an hour
 *   WORK_BUDGET_USD (5)      the most one writing round may use, passed to `claude`
 *   WORK_DIR                 where clones are kept
 *   WORK_JIRA_URL, WORK_JIRA_EMAIL, WORK_JIRA_TOKEN     only for Jira tasks
 */
import os from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RunBudget } from '../../jira-worker/src/claude-run.js';
import { readWorkPolicies } from '../../api/src/app-work.js';
import { Jira } from './jira.js';
import { claudeReviewer, claudeWriter } from './writer.js';
import { handle, type Engine } from './work.js';

const API = (process.env.TEST_ENGINE_API || 'http://127.0.0.1:8797').replace(/\/$/, '');
const ID = process.env.BUILDER_ID || `builder-${os.hostname().toLowerCase()}`;
const POLL_MS = Math.max(1000, Number(process.env.BUILDER_POLL_MS) || 15_000);
const BOARD_MS = 5 * 60_000;
const log = (msg: string) => console.log(`[builder] ${new Date().toISOString()} ${msg}`);

export const engine: Engine = {
  async post(path, body) {
    const res = await fetch(`${API}/api/v1/${path}`, {
      method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
      headers: { 'content-type': 'application/json', ...(process.env.WORKER_API_KEY ? { 'x-worker-key': process.env.WORKER_API_KEY } : {}) },
    });
    if (res.status === 204) return null;
    const answer: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${answer.error ?? path}`);
    return answer.data;
  },
};

/** Put the issues each switched-on application lets workers take on the engine's list. */
export async function readBoards(jira: Jira, to: Engine): Promise<number> {
  let taken = 0;
  for (const [application, policy] of Object.entries(await readWorkPolicies())) {
    if (!policy.enabled || !policy.jira) continue;
    try {
      for (const issue of await jira.open(policy.jira)) {
        const r = await to.post('work-items/offer', { application, issue, worker_id: ID }).catch((err) => { log(`${issue.key}: ${err.message}`); return null; });
        if (r?.item) taken++;
      }
    } catch (err) { log(`${application}'s board could not be read: ${(err as Error).message}`); }
  }
  return taken;
}

async function main(): Promise<void> {
  const once = process.argv.includes('--once');
  const jira = Jira.fromEnvironment();
  const writer = claudeWriter(), reviewer = claudeReviewer();
  const budget = new RunBudget(Math.max(1, Number(process.env.WORK_RUNS_PER_HOUR) || 4));
  let stopping = false, boardsAt = 0;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
    if (stopping) process.exit(130);
    stopping = true;
    log('stopping after the work in hand');
  });
  const on = Object.entries(await readWorkPolicies()).filter(([, p]) => p.enabled).map(([a]) => a);
  log(`${ID} on ${API}; switched on for: ${on.join(', ') || 'no application'}; Jira ${jira ? 'signed in' : 'not set up'}`);
  while (!stopping) {
    let worked = false;
    try {
      if (jira && Date.now() - boardsAt > BOARD_MS) { boardsAt = Date.now(); await readBoards(jira, engine); }
      if (budget.allow()) {
        const claim = await engine.post('work-items/claim', { worker_id: ID });
        if (claim) {
          budget.note();
          worked = true;
          log(`${claim.item.key} ${claim.item.title}`);
          const r = await handle(claim, { engine, writer, reviewer, jira });
          log(`${claim.item.key} ${r.outcome}${r.commit_sha ? ' ' + r.commit_sha : ''}: ${r.reason.slice(0, 300)}`);
        }
      }
    } catch (err) { log((err as Error).message); }
    if (once) return;
    if (!worked) for (let waited = 0; waited < POLL_MS && !stopping; waited += 500) await new Promise((r) => setTimeout(r, 500));
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((err) => { console.error(err); process.exitCode = 1; });
}
