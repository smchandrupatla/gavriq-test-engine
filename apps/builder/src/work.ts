/**
 * One piece of work from claim to check-in. Every step is reported to the engine, which keeps the record a person reads.
 *
 * The change is written in one worktree and judged in another, so nothing the writer left lying about (an ignored file, a
 * changed dependency) can help it pass:
 *   1. the branch's own checks pass before anything is changed;
 *   2. with only the new tests, they fail: the tests do show the problem;
 *   3. with the whole change, they pass;
 *   4. a second agent that did not write it agrees (`second_check`).
 * Then it is committed, put on top of whatever was checked in meanwhile and checked again, and pushed. Never forced.
 */
import { createHash } from 'node:crypto';
import { promptFor, reviewPromptFor, type Reviewer, type Writer } from './writer.js';
import { isTest, refusals, sensitiveFiles } from './guards.js';
import { clean, Repo, RepoError } from './repo.js';
import type { Jira } from './jira.js';
import type { WorkPolicy } from '../../api/src/app-work.js';

export interface Engine {
  post(path: string, body: Record<string, unknown>): Promise<any>;
}
export interface Claim { item: any; policy: WorkPolicy; guidance: string | null; earlier: string[] }
type Outcome = { outcome: 'checked_in' | 'awaiting_ok' | 'needs_person' | 'failed' | 'later'; reason: string; [more: string]: unknown };

/** How often one attempt may hand the writer its failures. */
const ROUNDS = 3;
const SIGN = 'Test engine worker';

export async function handle(claim: Claim, d: { engine: Engine; writer: Writer; reviewer?: Reviewer; jira: Jira | null; repo?: Repo; pulseMs?: number }): Promise<Outcome> {
  const { item, policy } = claim;
  const at = `work-items/${item.id}`;
  let lost: Error | null = null;
  const say = async (detail?: string) => { await d.engine.post(`${at}/progress`, { claim_id: item.claim_id, detail }); };
  const pulse = setInterval(() => { say().catch((err) => { if (/no longer yours/.test(err.message)) lost = err; }); }, d.pulseMs ?? 60_000);
  const repo = d.repo ?? new Repo(item.application_key, policy);
  const boardKey = item.kind === 'jira_task' ? item.source_ref as string : null;
  let result: Outcome;
  try {
    if (boardKey && !d.jira) throw new RepoError('This builder has no sign-in for Jira (WORK_JIRA_URL, WORK_JIRA_EMAIL, WORK_JIRA_TOKEN).', 'later');
    // A first try takes the issue on the board; a later one finds it where the first left it.
    if (boardKey && item.attempts === 1 && !item.approved_at && (await repo.fetchBase()) && !(await unreported(repo, item))) {
      const taken = await d.jira!.stillFree(boardKey, policy.jira!);
      if (taken) throw new RepoError(taken);
      await d.jira!.move(boardKey, policy.jira!.in_progress);
      await d.jira!.comment(boardKey, `${SIGN}: ${item.worker_id} started on this (${item.key}).`);
    }
    result = await build(claim, repo, d.writer, d.reviewer, say, () => { if (lost) throw lost; }, (patchSha, sensitive) =>
      d.engine.post(`${at}/may-check-in`, { claim_id: item.claim_id, patch_sha: patchSha, sensitive }));
  } catch (err) {
    if (/no longer yours/.test((err as Error).message)) { clearInterval(pulse); await repo.tidy(); throw err; }
    result = { outcome: err instanceof RepoError ? err.kind : 'failed', reason: clean((err as Error).message).slice(0, 2500) };
  } finally {
    clearInterval(pulse);
  }
  await repo.tidy();
  // The push cannot be taken back, so its report is tried for a while; if it still fails, the next claim finds the commit.
  const done = await retry(() => d.engine.post(`${at}/complete`, { claim_id: item.claim_id, ...result }), result.outcome === 'checked_in' ? 6 : 2);
  if (boardKey && d.jira) await tellBoard(d.jira, policy, item, result, done?.status).catch((err) => console.warn(`[builder] ${boardKey}: ${err.message}`));
  return result;
}

const mark = (item: any): string => `Work-Item: ${item.key}`;
/** A check-in of this item the engine has no record of: the push went through and the report about it did not. */
async function unreported(repo: Repo, item: any): Promise<string | null> {
  const sha = await repo.newestWith(mark(item));
  return sha && sha !== item.commit_sha ? sha : null;
}

async function build(claim: Claim, repo: Repo, writer: Writer, reviewer: Reviewer | undefined, say: (s: string) => Promise<void>, still: () => void,
  may: (patchSha: string, sensitive: boolean) => Promise<{ ok: boolean; reason?: string }>): Promise<Outcome> {
  const { item, policy } = claim;
  let base = await repo.fetchBase();
  const earlier = await unreported(repo, item);
  if (earlier) {
    const files = (await repo.git(`${repo.home}/repo`, ['show', '--format=', '--name-only', earlier])).split('\n').filter(Boolean);
    return { outcome: 'checked_in', reason: 'The check-in had gone through before its report did.', commit_sha: earlier, branch: policy.branch, files, checks: { failed_before: true, passed_after: true } };
  }

  await say(`Running ${policy.repo}'s own checks on ${policy.branch} (${base.slice(0, 12)}) before changing anything.`);
  const judge = await repo.worktree(base);
  const setup = await repo.run(judge, policy.setup);
  if (!setup.ok) return { outcome: 'later', reason: `The repository could not be set up: ${setup.output}` };
  await repo.reset(judge);
  const before = await repo.run(judge, policy.checks);
  if (!before.ok) return { outcome: 'later', reason: `${policy.branch} does not pass its own checks, so a fix could not be told from what is already broken. Nothing was changed. ${before.output}` };
  still();

  let patch = '', changes: Awaited<ReturnType<Repo['changes']>>['changes'] = [], summary = '';
  const proves = async (): Promise<string | null> => {
    const tests = changes.filter((c) => isTest(c.path, policy)).map((c) => c.path);
    await repo.reset(judge, base);
    await repo.apply(judge, patch, tests);
    if ((await repo.run(judge, policy.checks)).ok) return 'The new test passes without the change, so it does not show the problem. Write one that fails first.';
    await repo.reset(judge, base);
    await repo.apply(judge, patch);
    const after = await repo.run(judge, policy.checks);
    return after.ok ? null : `The checks fail with the change:\n${after.output}`;
  };

  if (item.approved_at && item.patch) {
    // A person approved exactly this change. It goes in as it is or not at all.
    patch = item.patch;
    summary = String(item.checks?.summary ?? '');
    const copy = await repo.worktree(base);
    try { await repo.apply(copy, patch); } catch { return { outcome: 'failed', reason: 'The approved change no longer fits the branch; a new one has to be made.' }; }
    ({ changes } = await repo.changes(copy));
    const why = [...refusals(changes, patch, policy)];
    if (why.length) return { outcome: 'needs_person', reason: why.join(' ') };
    const wrong = await proves();
    if (wrong) return { outcome: 'failed', reason: wrong };
  } else {
    const desk = await repo.worktree(base);
    let feedback: string | null = null;
    for (let round = 1; ; round++) {
      await say(round === 1 ? 'Working on the change.' : `Round ${round}: ${feedback!.split('\n')[0]!.slice(0, 300)}`);
      const w = await writer({ dir: desk, prompt: promptFor(item, policy, claim.guidance, claim.earlier, feedback) });
      still();
      if (w.verdict === 'not_the_application') return { outcome: 'needs_person', reason: `The application looks right and the test case or its data wrong: ${w.summary}` };
      if (w.verdict === 'cannot') return { outcome: 'needs_person', reason: w.summary || 'The fix writer could not do this.' };
      summary = w.summary;
      ({ changes, patch } = await repo.changes(desk));
      const why = changes.length ? refusals(changes, patch, policy) : ['Nothing was changed.'];
      feedback = why.length ? why.join('\n') : null;
      if (!feedback) {
        await say('Checking that the new test fails without the change and that everything passes with it.');
        feedback = await proves();
        if (!feedback && policy.second_check) {
          if (!reviewer) return { outcome: 'later', reason: 'This application wants a second agent to check every change and this builder has none.' };
          await say('A second agent is checking the change.');
          await repo.reset(judge, base);
          await repo.apply(judge, patch);
          const second = await reviewer({ dir: judge, prompt: reviewPromptFor(item, patch, summary, claim.guidance) });
          await say(`The second agent ${second.agree ? 'agrees' : 'does not agree'}: ${second.reason}`);
          if (!second.agree) feedback = `A second agent does not agree with the change: ${second.reason}`;
        }
      }
      still();
      if (!feedback) break;
      if (round >= ROUNDS) return { outcome: 'failed', reason: feedback };
    }
  }

  const files = changes.map((c) => c.path);
  const checks = { failed_before: true, passed_after: true, commands: policy.checks.map((c) => c.join(' ')), second_check: policy.second_check, summary };
  const hot = sensitiveFiles(changes);
  const patchSha = createHash('sha256').update(patch).digest('hex');
  const allowed = await may(patchSha, hot.length > 0);
  if (!allowed.ok) return { outcome: 'awaiting_ok', reason: `${allowed.reason} ${hot.length ? `(${hot.join(', ')}) ` : ''}${summary}`.trim(), patch, files, checks };

  let sha = await repo.commit(judge, [
    clean(String(item.title)).replace(/\s+/g, ' ').slice(0, 100), '', clean(summary), '',
    `Made by ${SIGN} ${item.worker_id}. Not reviewed by a person.`, mark(item), ...(item.case_key ? [`Test-Case: ${item.case_key}`] : []), `Source: ${item.source_ref}`,
  ].join('\n'));
  for (let turn = 1; turn <= 4; turn++) {
    const now = await repo.fetchBase();
    if (now !== base) {
      await say(`${policy.branch} moved to ${now.slice(0, 12)}; checking again on top of it.`);
      base = now;
      sha = await repo.rebase(judge, now);
      const again = await repo.run(judge, [...policy.setup, ...policy.checks]);
      await repo.git(judge, ['reset', '--quiet', '--hard', 'HEAD']);
      if (!again.ok) return { outcome: 'failed', reason: `The change and what was checked in meanwhile do not pass together: ${again.output}` };
    }
    // The engine has the last word, as late as can be.
    const last = await may(patchSha, hot.length > 0);
    if (!last.ok) return { outcome: 'awaiting_ok', reason: `${last.reason} ${summary}`, patch, files, checks };
    if (await repo.push(judge)) return { outcome: 'checked_in', reason: summary, commit_sha: sha, branch: policy.branch, files, checks };
  }
  return { outcome: 'failed', reason: `${policy.branch} kept moving; the change was not checked in.` };
}

async function tellBoard(jira: Jira, policy: WorkPolicy, item: any, r: Outcome, status?: string): Promise<void> {
  const key = item.source_ref as string;
  if (r.outcome === 'checked_in') {
    await jira.comment(key, `${SIGN}: checked in to ${policy.branch} of ${policy.repo} as ${r.commit_sha}.\n${r.reason}\nFiles: ${(r.files as string[]).join(', ')}\nA new test fails without the change and all checks pass with it. Not reviewed by a person (${item.key}).`);
    await jira.move(key, policy.jira!.review);
  } else if (r.outcome === 'awaiting_ok') {
    await jira.comment(key, `${SIGN}: the change is ready and waits for a person's OK in the test engine (${item.key}). ${r.reason}`);
  } else if (status === 'needs_person') {
    await jira.comment(key, `${SIGN}: stopped, a person has to look (${item.key}). ${r.reason.slice(0, 1500)}`);
    await jira.label(key, 'needs-owner');
  }
}

async function retry<T>(work: () => Promise<T>, times: number): Promise<T> {
  for (let n = 1; ; n++) {
    try { return await work(); } catch (err) {
      if (n >= times || /HTTP 4\d\d|no longer yours/.test((err as Error).message)) throw err;
      await new Promise((r) => setTimeout(r, Math.min(60_000, 1000 * 2 ** n)));
    }
  }
}
