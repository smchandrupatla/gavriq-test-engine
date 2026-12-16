#!/usr/bin/env node
/**
 * PR merger for the test engine, adapted from the Sand Bench poller (sand-bench-enterprise/scripts/pr-merger/poll.mjs).
 * It keeps merging open pull requests with a merge commit, without touching anyone's working tree: every action is a `gh` call.
 *
 *   node scripts/pr-merger/poll.mjs                 loop forever (every 120 s)
 *   node scripts/pr-merger/poll.mjs --once          one cycle, then exit
 *   node scripts/pr-merger/poll.mjs --dry-run       evaluate and log; merge nothing, change nothing
 *   node scripts/pr-merger/poll.mjs --interval 60   seconds between cycles
 *   node scripts/pr-merger/poll.mjs --repo owner/name   another repository (default: the one this folder belongs to)
 *
 * A pull request is merged when it is open, not a draft, carries none of the labels hold / do-not-merge / wip / needs-operator, and GitHub
 * reports it as CLEAN (it merges without conflicts and every required check passed). A branch that is BEHIND main is brought up to date
 * and merged on a later cycle. One with conflicts, or with a failing check, is left alone: it gets one comment saying why, and after
 * MAX_ATTEMPTS cycles the label needs-operator, so it is not retried forever. Result of each cycle: logs/pr-merger/poll.log.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const DRY = flag('--dry-run'), ONCE = flag('--once');
const INTERVAL_MS = Number(opt('--interval', process.env.PR_MERGER_INTERVAL_S || 120)) * 1000;
const MAX_ATTEMPTS = Number(process.env.PR_MERGER_MAX_ATTEMPTS || 3);
const REPO = opt('--repo', process.env.PR_MERGER_REPO || '');
const HOLD = new Set(['hold', 'do-not-merge', 'wip', 'needs-operator']);
const LOGDIR = resolve(ROOT, 'logs', 'pr-merger'), STATE = resolve(LOGDIR, 'state.json');
mkdirSync(LOGDIR, { recursive: true });
const log = (m) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); appendFileSync(resolve(LOGDIR, 'poll.log'), l + '\n'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const repoArgs = REPO ? ['--repo', REPO] : [];
const gh = (...a) => execFileSync('gh', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 << 20 });
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { attempts: {}, commented: {} };
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2));

/**
 * What to do with one pull request. Pure: takes gh's view of it and returns { action, why }.
 * Actions: merge, update (bring the branch up to date), wait (checks still running), skip (a hold label or draft), blocked (needs a person).
 */
export function decide(pr) {
  if (pr.isDraft) return { action: 'skip', why: 'draft' };
  const held = (pr.labels || []).map((l) => l.name).filter((n) => HOLD.has(n));
  if (held.length) return { action: 'skip', why: `label ${held.join(', ')}` };
  const checks = (pr.statusCheckRollup || []).map((c) => c.conclusion || c.status || '');
  const failing = checks.filter((c) => ['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(c));
  if (pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY') return { action: 'blocked', why: 'it has merge conflicts with main' };
  if (failing.length) return { action: 'blocked', why: `${failing.length} check(s) failed` };
  if (pr.mergeStateStatus === 'BEHIND') return { action: 'update', why: 'its branch is behind main' };
  if (pr.mergeStateStatus === 'CLEAN' || pr.mergeStateStatus === 'HAS_HOOKS') return { action: 'merge', why: 'clean, checks passed' };
  if (pr.mergeStateStatus === 'UNSTABLE') return { action: 'wait', why: 'a non-required check is not green yet' };
  return { action: 'wait', why: `state ${pr.mergeStateStatus || 'unknown'}` };
}

function cycle() {
  let prs;
  try { prs = JSON.parse(gh('pr', 'list', ...repoArgs, '--state', 'open', '--limit', '100', '--json', 'number,title,isDraft,labels,mergeable,mergeStateStatus,statusCheckRollup,headRefName')); }
  catch (e) { log(`could not list pull requests: ${String(e.stderr || e.message).split('\n')[0]}`); return; }
  if (!prs.length) { log('no open pull requests'); return; }
  for (const pr of prs.sort((a, b) => a.number - b.number)) {
    const { action, why } = decide(pr), n = pr.number;
    if (action === 'merge') {
      if (DRY) { log(`#${n} would merge (${why}): ${pr.title}`); continue; }
      try { gh('pr', 'merge', String(n), ...repoArgs, '--merge'); log(`#${n} merged with a merge commit: ${pr.title}`); delete state.attempts[n]; }
      catch (e) { log(`#${n} merge failed: ${String(e.stderr || e.message).split('\n')[0].slice(0, 200)}`); state.attempts[n] = (state.attempts[n] || 0) + 1; }
    } else if (action === 'update') {
      if (DRY) { log(`#${n} would update its branch (${why})`); continue; }
      try { gh('pr', 'update-branch', String(n), ...repoArgs); log(`#${n} branch updated; it merges on a later cycle`); }
      catch (e) { log(`#${n} could not update its branch: ${String(e.stderr || e.message).split('\n')[0].slice(0, 200)}`); }
    } else if (action === 'blocked') {
      state.attempts[n] = (state.attempts[n] || 0) + 1;
      log(`#${n} needs a person (${why}), cycle ${state.attempts[n]} of ${MAX_ATTEMPTS}: ${pr.title}`);
      if (DRY) continue;
      try {
        if (!state.commented[n]) { gh('pr', 'comment', String(n), ...repoArgs, '--body', `PR merger: not merged, because ${why}. It will be tried again each cycle.`); state.commented[n] = true; }
        if (state.attempts[n] >= MAX_ATTEMPTS) { gh('pr', 'edit', String(n), ...repoArgs, '--add-label', 'needs-operator'); log(`#${n} labelled needs-operator and parked`); }
      } catch (e) { log(`#${n} could not comment or label: ${String(e.stderr || e.message).split('\n')[0].slice(0, 160)}`); }
    } else log(`#${n} ${action} (${why}): ${pr.title}`);
  }
  if (!DRY) save();
}

/** The label that parks a pull request must exist before it can be added. Created once at start (never in a dry run). */
function ensureLabel() {
  if (DRY) return;
  try { if (!JSON.parse(gh('label', 'list', ...repoArgs, '--json', 'name', '--limit', '200')).some((l) => l.name === 'needs-operator')) gh('label', 'create', 'needs-operator', ...repoArgs, '--color', 'B60205', '--description', 'pr-merger: blocked after repeated attempts, needs a person'); }
  catch (e) { log(`could not check or create the needs-operator label: ${String(e.stderr || e.message).split('\n')[0].slice(0, 160)}`); }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1] === import.meta.filename) {
  log(`pr-merger on ${REPO || 'this repository'}: ${DRY ? 'dry run, ' : ''}${ONCE ? 'one cycle' : `every ${INTERVAL_MS / 1000} s`}, merge commits`);
  ensureLabel();
  do { cycle(); if (!ONCE) await sleep(INTERVAL_MS); } while (!ONCE);
}
