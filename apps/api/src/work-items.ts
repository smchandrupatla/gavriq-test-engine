/**
 * Code work: the queue of things a builder (apps/builder) fixes in an application's own repository, and the record of what
 * it did. Two sources feed it:
 *
 *   - a failing case whose application is at fault: its defect was released from the defect log (by a person, or because
 *     the application auto-approves) and either a reviewer resolved it as `fix_application` or the fixer agent found a
 *     production defect. A held defect, or one nobody has judged, is never handed out;
 *   - an issue on the application's Jira board that its entry in config/app-work.json lets a worker take.
 *
 *   queued ─► working ─► checked_in ─► proving ─► proved
 *     ▲          │  └──► awaiting_ok (a person approves the finished change) ─► queued
 *     └──────────┴─────► needs_person (security-sensitive, out of attempts, or something only a person can settle)
 *
 * The engine never marks a change reviewed: a check-in is recorded as made by a worker and not reviewed by a person.
 */
import { createHash, randomUUID } from 'node:crypto';
import { query, withTransaction } from './db/client.js';
import { claimReport, DefectError, requestRerun, updateDefect } from './defects/service.js';
import { isReadyForRerun } from './feedback-loop.js';
import { createDeployment } from './infra.js';
import { loadRun, queueRun } from './routes/trigger.js';
import { mayWorkOn, readWorkPolicies, type WorkPolicy } from './app-work.js';
import { isSecuritySensitive, needsGoAhead, tierOf, type Candidate } from '../../jira-worker/src/pick.js';

/** A builder reports every minute; one that is silent this long is gone and its item goes back to the queue. */
export const LEASE_MINUTES = 15;
/** How long an item waits when the repository was not fit to work on (its own checks fail, or main kept moving). */
export const LATER_MINUTES = 30;

export class WorkError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\0/g, '').slice(0, max) : '');
export const patchSha = (patch: string): string => createHash('sha256').update(patch).digest('hex');

export async function note(itemId: string, by: string, event: string, detail?: string | null): Promise<void> {
  await query(`INSERT INTO work_item_events (work_item_id, by, event, detail) VALUES ($1,$2,$3,$4)`,
    [itemId, by.slice(0, 120), event.slice(0, 40), detail ? detail.slice(0, 4000) : null]);
}

// ------------------------------------------------------------------ feeding the queue

/** Queue the released defects of one application that are the application's fault. */
async function feedDefects(application: string): Promise<void> {
  const { rows } = await query(
    `SELECT d.id, d.key, d.case_key, d.case_name, d.test_type, d.message, d.severity, d.category, d.report_id,
            dl.environment_key, dl.application_version, dl.run_id, dl.resolution_notes,
            tc.objective, tc.expected_results, tc.steps, tc.tags
       FROM defects d
       JOIN defect_reports r ON r.id = d.report_id AND NOT r.held
       JOIN defect_log dl ON dl.defect_id = d.id AND dl.status = 'sent'
       JOIN applications a ON a.id = dl.application_id
       LEFT JOIN test_cases tc ON tc.id = d.test_case_id
      WHERE a.key = $1 AND d.status IN ('open', 'reopened', 'acknowledged')
        AND (dl.resolution = 'fix_application'
             OR (dl.resolution IS NULL AND EXISTS (
                  SELECT 1 FROM fix_proposals p WHERE p.case_key = d.case_key AND p.run_id = dl.run_id AND p.classification = 'prod_defect')))
        AND NOT EXISTS (SELECT 1 FROM work_items w WHERE w.application_key = $1 AND w.kind = 'code_fix' AND w.source_ref = d.key)
      ORDER BY d.created_at LIMIT 50`, [application]);
  for (const d of rows as any[]) {
    const title = `${d.case_key}: ${d.case_name || 'failing test case'}`;
    await add({
      kind: 'code_fix', application_key: application, source_ref: d.key, title, case_key: d.case_key,
      environment_key: d.environment_key, defect_id: d.id, priority: d.severity === 'high' ? 10 : 20,
      sensitive: isSecuritySensitive({ summary: title, labels: d.tags ?? [] } as unknown as Candidate),
      detail: {
        defect: d.key, failure: str(d.message, 4000), test_type: d.test_type, what_it_checks: str(d.objective, 2000),
        expected: str(d.expected_results, 2000), steps: str(JSON.stringify(d.steps ?? null), 12_000),
        version: d.application_version, environment: d.environment_key, reviewer_notes: str(d.resolution_notes, 2000),
      },
      by: 'engine', why: `Defect ${d.key} was released and judged the application's fault.`,
    });
  }
}

interface NewItem {
  kind: 'code_fix' | 'jira_task'; application_key: string; source_ref: string; title: string; detail: object; priority: number;
  sensitive: boolean; by: string; why: string; case_key?: string | null; environment_key?: string | null; defect_id?: string | null;
}

async function add(n: NewItem): Promise<any | null> {
  const { rows } = await query(
    `INSERT INTO work_items (kind, application_key, source_ref, title, detail, priority, sensitive, case_key, environment_key, defect_id)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10)
     ON CONFLICT (application_key, kind, source_ref) DO NOTHING RETURNING *`,
    [n.kind, n.application_key, n.source_ref, n.title.slice(0, 300), JSON.stringify(n.detail), n.priority, n.sensitive,
      n.case_key ?? null, n.environment_key ?? null, n.defect_id ?? null]);
  if (!rows[0]) return null;
  await note(rows[0].id, n.by, 'queued', n.why + (n.sensitive ? ' It touches a security-sensitive area, so a person has to say go first.' : ''));
  return rows[0];
}

/** A builder found an issue on the application's board. The engine decides whether it may be taken, not the builder. */
export async function offerIssue(body: Record<string, unknown>, by: string): Promise<{ item: any | null; reason?: string }> {
  const application = str(body.application, 120);
  const issue = (body.issue && typeof body.issue === 'object' ? body.issue : {}) as Record<string, unknown>;
  const key = str(issue.key, 40), type = str(issue.type, 50), title = str(issue.title, 300);
  const labels = Array.isArray(issue.labels) ? issue.labels.filter((l): l is string => typeof l === 'string').slice(0, 50) : [];
  const { [application]: policy } = await readWorkPolicies();
  const may = await mayWorkOn(application, policy);
  if (!may.ok) throw new WorkError(409, may.reason);
  const jira = may.policy.jira;
  if (!jira) throw new WorkError(409, `${application} has no Jira board in config/app-work.json.`);
  if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(key) || !title) throw new WorkError(400, 'issue.key and issue.title are required');
  if (!key.startsWith(jira.project + '-')) throw new WorkError(409, `${key} is not in ${application}'s project ${jira.project}.`);
  if (jira.label !== null && !labels.includes(jira.label)) throw new WorkError(409, `${key} does not carry the label ${jira.label}.`);
  if (!jira.types.some((t) => t.toLowerCase() === type.toLowerCase())) throw new WorkError(409, `${key} is a ${type || 'nothing named'}; workers take ${jira.types.join(', ')}.`);
  const candidate = { key, summary: title, type, labels, priority: str(issue.priority, 30) } as unknown as Candidate;
  const item = await add({
    kind: 'jira_task', application_key: application, source_ref: key, title: `${key}: ${title}`, priority: 20 + tierOf(type) * 10,
    // The owner's own go label on the issue counts; otherwise large or sensitive issues wait here for a go.
    sensitive: needsGoAhead(candidate, false),
    detail: { issue: key, type, priority: str(issue.priority, 30), description: str(issue.description, 30_000), labels, url: str(issue.url, 500) },
    by, why: `Taken from the Jira board of ${application}.`,
  });
  return item ? { item } : { item: null, reason: `${key} is already on the list.` };
}

// ------------------------------------------------------------------ a builder's side

/** Put back the items of builders that stopped answering. */
export async function releaseLostItems(): Promise<void> {
  const { rows } = await query(`SELECT id, application_key, worker_id FROM work_items WHERE status = 'working' AND lease_until < now()`);
  if (!rows.length) return;
  const policies = await readWorkPolicies().catch(() => ({} as Record<string, WorkPolicy>));
  for (const r of rows as any[]) {
    const why = `${r.worker_id} stopped answering.`;
    const { rows: back } = await query(
      `UPDATE work_items SET status = CASE WHEN attempts < $2 THEN 'queued' ELSE 'needs_person' END, reason = $3,
              claim_id = NULL, worker_id = NULL, lease_until = NULL, updated_at = now()
        WHERE id = $1 AND status = 'working' AND lease_until < now() RETURNING status`,
      [r.id, policies[r.application_key]?.attempts ?? 1, why]);
    if (back[0]) await note(r.id, 'engine', back[0].status, why);
  }
}

export interface Claimed { item: any; policy: WorkPolicy; guidance: string | null; earlier: string[] }

/** The next item for a builder, or null. Refusals are kept so the page can say why nothing moves. */
export async function claimItem(workerId: string, applications?: string[]): Promise<Claimed | null> {
  await releaseLostItems();
  const policies = await readWorkPolicies();
  const allowed = new Map<string, { policy: WorkPolicy; guidance: string | null }>();
  for (const [app, policy] of Object.entries(policies)) {
    if (!policy.enabled || (applications && !applications.includes(app))) continue;
    const may = await mayWorkOn(app, policy);
    if (!may.ok) continue;
    allowed.set(app, may);
    await feedDefects(app);
  }
  if (!allowed.size) return null;
  for (;;) {
    const { rows } = await query(
      `UPDATE work_items SET status = 'working', worker_id = $1, claim_id = $2, claimed_at = now(), attempts = attempts + 1,
              lease_until = now() + make_interval(mins => $4), not_before = NULL, reason = NULL, updated_at = now()
        WHERE id = (SELECT id FROM work_items
                     WHERE status = 'queued' AND application_key = ANY($3::text[]) AND (NOT sensitive OR go_at IS NOT NULL)
                       AND (not_before IS NULL OR not_before <= now())
                     ORDER BY priority, created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING *`, [workerId, randomUUID(), [...allowed.keys()], LEASE_MINUTES]);
    const item = rows[0] as any;
    if (!item) return null;
    if (item.kind === 'code_fix') {
      const taken = await takeDefect(item, workerId);
      if (taken) { await close(item, 'cancelled', workerId, taken); continue; }
    }
    await note(item.id, workerId, 'started', `Attempt ${item.attempts}.`);
    const { rows: earlier } = await query(
      `SELECT detail FROM work_item_events WHERE work_item_id = $1 AND event IN ('failed', 'still_failing') ORDER BY id DESC LIMIT 3`, [item.id]);
    return { item, ...allowed.get(item.application_key)!, earlier: earlier.map((e: any) => e.detail) };
  }
}

/** Take the defect in the engine's own defect lane; a reason when someone else has it. */
async function takeDefect(item: any, workerId: string): Promise<string | null> {
  const { rows } = await query(
    `SELECT d.key, d.status, d.assignee, r.key AS report, r.status AS report_status FROM defects d JOIN defect_reports r ON r.id = d.report_id WHERE d.id = $1`,
    [item.defect_id]);
  const d = rows[0] as any;
  if (!d) return 'The defect no longer exists.';
  if (['verified', 'wont_fix', 'fixed'].includes(d.status)) return `Defect ${d.key} is already ${d.status}.`;
  try {
    if (['open', 'reopened'].includes(d.report_status)) await claimReport(d.report, 'code-work');
    else if (d.status === 'acknowledged' || d.status === 'in_fix') {
      const { rows: owner } = await query(`SELECT claimed_by FROM defect_reports WHERE key = $1`, [d.report]);
      if (owner[0]?.claimed_by !== 'code-work') return `Report ${d.report} is with ${owner[0]?.claimed_by ?? 'someone else'}.`;
    }
    await updateDefect(d.key, { status: 'in_fix', assignee: workerId, by: workerId, note: `Taken by a builder as ${item.key}.` });
    return null;
  } catch (err) {
    if (err instanceof DefectError) return err.message;
    throw err;
  }
}

async function held(ref: string, claimId: unknown): Promise<any> {
  const { rows } = await query(`SELECT * FROM work_items WHERE id::text = $1 OR key = $1`, [ref]);
  if (!rows[0]) throw new WorkError(404, 'Work item not found');
  if (rows[0].status !== 'working' || !claimId || rows[0].claim_id !== claimId) {
    throw new WorkError(409, `${rows[0].key} is no longer yours; stop work on it and check nothing in.`);
  }
  return rows[0];
}

/** A sign of life, with what the builder is doing when that changed. */
export async function progress(ref: string, body: Record<string, unknown>): Promise<any> {
  const item = await held(ref, body.claim_id);
  await query(`UPDATE work_items SET lease_until = now() + make_interval(mins => $2), updated_at = now() WHERE id = $1`, [item.id, LEASE_MINUTES]);
  const detail = str(body.detail, 4000);
  if (detail) await note(item.id, item.worker_id, 'step', detail);
  return { key: item.key };
}

/** Asked right before the push. The last word is the engine's: still the claim holder, still switched on, OK given when one is needed. */
export async function mayCheckIn(ref: string, body: Record<string, unknown>): Promise<{ ok: boolean; reason?: string }> {
  const item = await held(ref, body.claim_id);
  const may = await mayWorkOn(item.application_key, (await readWorkPolicies())[item.application_key]);
  if (!may.ok) return { ok: false, reason: may.reason };
  const approved = Boolean(item.approved_at) && item.patch_sha === body.patch_sha;
  if (body.sensitive === true && !item.go_at && !approved) return { ok: false, reason: 'The change touches a security-sensitive file.' };
  if (may.policy.delivery === 'ask' && !approved) return { ok: false, reason: 'This application asks for a person\'s OK before a check-in.' };
  await query(`UPDATE work_items SET lease_until = now() + make_interval(mins => $2), updated_at = now() WHERE id = $1`, [item.id, LEASE_MINUTES]);
  return { ok: true };
}

const OUTCOMES = ['checked_in', 'awaiting_ok', 'needs_person', 'failed', 'later'] as const;

export async function complete(ref: string, body: Record<string, unknown>): Promise<any> {
  const outcome = body.outcome as (typeof OUTCOMES)[number];
  if (!OUTCOMES.includes(outcome)) throw new WorkError(400, `outcome must be one of ${OUTCOMES.join(', ')}`);
  const item = await held(ref, body.claim_id);
  const reason = str(body.reason, 3000);
  const checks = body.checks && typeof body.checks === 'object' ? body.checks as Record<string, unknown> : {};
  const files = Array.isArray(body.files) ? body.files.map((f) => str(f, 300)).filter(Boolean).slice(0, 200) : [];

  if (outcome === 'checked_in') {
    const sha = str(body.commit_sha, 40);
    if (!/^[a-f0-9]{40}$/.test(sha)) throw new WorkError(400, 'commit_sha must be the full commit id');
    if (checks.failed_before !== true || checks.passed_after !== true) throw new WorkError(400, 'checks must show the new test failing before the change and everything passing after it');
    await query(
      `UPDATE work_items SET status = 'checked_in', commit_sha = $2, branch = $3, files = $4::jsonb, checks = $5::jsonb, reason = $6,
              checked_in_at = now(), claim_id = NULL, lease_until = NULL, patch = NULL, updated_at = now() WHERE id = $1`,
      [item.id, sha, str(body.branch, 100), JSON.stringify(files), JSON.stringify(checks), reason || null]);
    await note(item.id, item.worker_id, 'checked_in',
      `Checked in ${sha.slice(0, 12)} to ${str(body.branch, 100)}: ${files.join(', ')}. ${reason} Made by a worker; not reviewed by a person.`);
    if (item.defect_id) await afterCodeFix(item, sha);
    return get(item.id);
  }
  if (outcome === 'awaiting_ok') {
    const patch = typeof body.patch === 'string' ? body.patch : '';
    if (!patch || patch.length > 500_000) throw new WorkError(400, 'patch is required (at most 500,000 characters)');
    await query(
      `UPDATE work_items SET status = 'awaiting_ok', patch = $2, patch_sha = $3, files = $4::jsonb, checks = $5::jsonb, reason = $6, approved_at = NULL,
              approved_by = NULL, claim_id = NULL, lease_until = NULL, updated_at = now() WHERE id = $1`,
      [item.id, patch, patchSha(patch), JSON.stringify(files), JSON.stringify(checks), reason || null]);
    await note(item.id, item.worker_id, 'awaiting_ok', reason || 'The change is finished and waits for a person to approve it.');
    return get(item.id);
  }
  if (outcome === 'needs_person') return close(item, 'needs_person', item.worker_id, reason || 'The builder could not settle this.');

  // failed costs an attempt; later does not, because the item was never at fault.
  const { [item.application_key]: policy } = await readWorkPolicies();
  if (outcome === 'failed' && item.attempts >= (policy?.attempts ?? 1)) {
    await note(item.id, item.worker_id, 'failed', reason);
    return close(item, 'needs_person', 'engine', `${item.attempts} attempt(s) did not get there. Last: ${reason}`);
  }
  await query(
    `UPDATE work_items SET status = 'queued', reason = $2, claim_id = NULL, worker_id = NULL, lease_until = NULL, approved_at = NULL, approved_by = NULL,
            patch = NULL, patch_sha = NULL, attempts = attempts - $3, not_before = CASE WHEN $3 = 1 THEN now() + make_interval(mins => $4) END,
            updated_at = now() WHERE id = $1`, [item.id, reason || null, outcome === 'later' ? 1 : 0, LATER_MINUTES]);
  await note(item.id, item.worker_id, outcome, reason);
  return get(item.id);
}

async function close(item: any, status: 'needs_person' | 'cancelled', by: string, reason: string): Promise<any> {
  await query(`UPDATE work_items SET status = $2, reason = $3, claim_id = NULL, lease_until = NULL, updated_at = now() WHERE id = $1`, [item.id, status, reason.slice(0, 3000)]);
  await note(item.id, by, status, reason);
  return get(item.id);
}

// ------------------------------------------------------------------ proving a check-in with the case itself

async function afterCodeFix(item: any, sha: string): Promise<void> {
  const { rows } = await query(`SELECT key FROM defects WHERE id = $1`, [item.defect_id]);
  if (rows[0]) {
    await updateDefect(rows[0].key, { status: 'fixed', fix_ref: sha, by: item.worker_id, note: `Checked in by ${item.key}; not reviewed by a person.` })
      .catch((err) => note(item.id, 'engine', 'step', `The defect could not be marked fixed: ${(err as Error).message}`));
  }
  const { [item.application_key]: policy } = await readWorkPolicies();
  if (!policy || policy.after_checkin === 'wait') {
    await note(item.id, 'engine', 'step', `${item.case_key} proves the fix when it next passes, once the application runs the new code.`);
    return;
  }
  const request = {
    application: item.application_key, environment: policy.environment!, scope: { case_keys: [item.case_key] },
    reason: `Prove ${item.key} (${sha.slice(0, 12)})`, trigger_source: 'code-work', requested_by: 'code-work', metadata: { work_item: item.key },
  };
  let proof: string | null = null, problem = '';
  if (policy.after_checkin === 'deploy') {
    const d = await createDeployment({ environment: policy.environment!, application: item.application_key, mode: 'deploy_and_run', ref: policy.branch,
      reason: request.reason, requested_by: 'code-work', run_request: { planner: 'run', ...request } });
    if (d.status < 400 && d.body?.data?.id) proof = `deploy:${d.body.data.id}`; else problem = String(d.body?.error ?? d.status);
  } else {
    const r = await queueRun(request, 'code-work');
    if (r.status === 202 && r.body?.data?.run_id) proof = r.body.data.run_id; else problem = String(r.body?.error ?? r.status);
  }
  if (!proof) { await note(item.id, 'engine', 'step', `The proof run could not start (${problem}); the next pass of ${item.case_key} proves the fix.`); return; }
  await query(`UPDATE work_items SET status = 'proving', proof_run_id = $2, updated_at = now() WHERE id = $1`, [item.id, proof]);
  await note(item.id, 'engine', 'proving', proof.startsWith('deploy:') ? 'Deploying the fix, then running the case.' : `Running ${item.case_key} again.`);
}

async function proved(item: any, runId: string): Promise<void> {
  await query(`UPDATE work_items SET status = 'proved', proof_run_id = $2, updated_at = now() WHERE id = $1`, [item.id, runId]);
  await note(item.id, 'engine', 'proved', `${item.case_key} passed after the check-in (run ${runId}).`);
  // The defect itself is verified only by the engine's own rerun of its report, once every defect in it is settled.
  const { rows } = await query(
    `SELECT r.key, r.status, (SELECT json_agg(json_build_object('status', x.status)) FROM defects x WHERE x.report_id = r.id) AS defects
       FROM defects d JOIN defect_reports r ON r.id = d.report_id WHERE d.id = $1`, [item.defect_id]);
  const r = rows[0] as any;
  if (r && ['with_pm', 'fixing'].includes(r.status) && isReadyForRerun(r.defects ?? [])) await requestRerun(r.key, 'code-work').catch(() => {});
}

/** Follow the proof runs, and the cases that ran again by themselves. Called every minute (server.ts). */
export async function workTick(): Promise<void> {
  await releaseLostItems();
  const { rows } = await query(`SELECT * FROM work_items WHERE status IN ('proving', 'checked_in') AND kind = 'code_fix'`);
  for (const item of rows as any[]) {
    if (item.status === 'checked_in') {
      const { rows: pass } = await query(
        `SELECT coalesce(e.metadata->>'run_group', e.id::text) AS run FROM execution_results er JOIN executions e ON e.id = er.execution_id
           JOIN test_cases tc ON tc.id = er.test_case_id
          WHERE tc.key = $1 AND er.status = 'passed' AND er.started_at > $2 ORDER BY er.finished_at LIMIT 1`, [item.case_key, item.checked_in_at]);
      if (pass[0]) await proved(item, (pass[0] as any).run);
      continue;
    }
    let runId = String(item.proof_run_id);
    if (runId.startsWith('deploy:')) {
      const { rows: dep } = await query(`SELECT status, run_id, error FROM deployments WHERE id::text = $1`, [runId.slice(7)]);
      const d = dep[0] as any;
      if (d?.status === 'failed' || !d) { await close(item, 'needs_person', 'engine', `The fix is checked in, but its deploy failed: ${d?.error ?? 'the deploy is gone'}`); continue; }
      if (!d.run_id) continue;
      runId = d.run_id;
      await query(`UPDATE work_items SET proof_run_id = $2 WHERE id = $1`, [item.id, runId]);
    }
    const run = await loadRun(runId);
    if (!run || run.executions.some((e: any) => ['queued', 'preparing', 'running'].includes(e.status))) continue;
    const result = run.results.find((r: any) => r.case_key === item.case_key);
    if (result?.status === 'passed') { await proved(item, runId); continue; }
    if (!result || !['failed', 'error', 'timed_out'].includes(result.status)) {
      await query(`UPDATE work_items SET status = 'checked_in', updated_at = now() WHERE id = $1`, [item.id]);
      await note(item.id, 'engine', 'step', `The proof run ended without a verdict (${result?.status ?? 'no result'}); the next pass proves the fix.`);
      continue;
    }
    const why = `The fix is checked in (${String(item.commit_sha).slice(0, 12)}), but the case still fails: ${str(result.message, 1500)}`;
    await note(item.id, 'engine', 'still_failing', why);
    const { [item.application_key]: policy } = await readWorkPolicies();
    if (item.attempts >= (policy?.attempts ?? 1)) { await close(item, 'needs_person', 'engine', why); continue; }
    await query(`UPDATE work_items SET status = 'queued', reason = $2, worker_id = NULL, updated_at = now() WHERE id = $1`, [item.id, why]);
    const { rows: d } = await query(`SELECT key FROM defects WHERE id = $1`, [item.defect_id]);
    if (d[0]) await updateDefect((d[0] as any).key, { status: 'in_fix', by: 'engine', note: why }).catch(() => {});
  }
}

// ------------------------------------------------------------------ a person's side

export async function get(ref: string): Promise<any> {
  const { rows } = await query(`SELECT * FROM work_items WHERE id::text = $1 OR key = $1`, [ref]);
  if (!rows[0]) throw new WorkError(404, 'Work item not found');
  const { rows: events } = await query(`SELECT at, by, event, detail FROM work_item_events WHERE work_item_id = $1 ORDER BY id`, [(rows[0] as any).id]);
  const { claim_id: _secret, ...item } = rows[0] as any;
  return { ...item, events };
}

export async function list(q: { application?: string; status?: string; limit?: number }): Promise<any[]> {
  const { rows } = await query(
    `SELECT id, key, kind, application_key, source_ref, title, status, sensitive, go_by, go_at, attempts, worker_id, claimed_at, commit_sha, branch, files,
            checked_in_at, proof_run_id, reason, approved_by, case_key, created_at, updated_at
       FROM work_items WHERE ($1::text IS NULL OR application_key = $1) AND ($2::text IS NULL OR status = $2)
      ORDER BY updated_at DESC LIMIT $3`,
    [q.application || null, q.status || null, Math.min(Math.max(Number(q.limit) || 100, 1), 500)]);
  return rows;
}

/** Every application's switch, how a fix is delivered, and why nothing moves when nothing does. */
export async function overview(): Promise<any[]> {
  const out = [];
  for (const [application, policy] of Object.entries(await readWorkPolicies())) {
    const may = await mayWorkOn(application, policy);
    out.push({ application, enabled: policy.enabled, ready: may.ok, reason: may.ok ? null : may.reason, delivery: policy.delivery, second_check: policy.second_check, repo: policy.repo,
      branch: policy.branch, after_checkin: policy.after_checkin, jira: policy.jira ? { project: policy.jira.project, label: policy.jira.label } : null });
  }
  return out;
}

/** go: start a sensitive item. approve: check in the finished change, exactly as shown. retry and cancel do what they say. */
export async function decide(ref: string, action: string, by: string, body: Record<string, unknown> = {}): Promise<any> {
  return withTransaction(async (db) => {
    const { rows } = await db.query(`SELECT * FROM work_items WHERE id::text = $1 OR key = $1 FOR UPDATE`, [ref]);
    const item = rows[0] as any;
    if (!item) throw new WorkError(404, 'Work item not found');
    const wrong = () => new WorkError(409, `${item.key} is ${item.status}; it cannot be given ${action}.`);
    let set: string;
    if (action === 'go') {
      if (item.status !== 'queued' || !item.sensitive) throw wrong();
      set = `go_by = $2, go_at = now()`;
    } else if (action === 'approve') {
      if (item.status !== 'awaiting_ok') throw wrong();
      if (body.patch_sha !== item.patch_sha) throw new WorkError(409, 'The change is not the one you looked at; open it again.');
      set = `status = 'queued', approved_by = $2, approved_at = now(), attempts = GREATEST(attempts - 1, 0)`;
    } else if (action === 'retry') {
      if (!['needs_person', 'awaiting_ok', 'cancelled'].includes(item.status)) throw wrong();
      set = `status = 'queued', attempts = 0, reason = 'Tried again by ' || $2, patch = NULL, patch_sha = NULL, approved_at = NULL, approved_by = NULL, not_before = NULL`;
    } else if (action === 'cancel') {
      if (['proved', 'cancelled'].includes(item.status)) throw wrong();
      set = `status = 'cancelled', reason = 'Cancelled by ' || $2, claim_id = NULL, lease_until = NULL`;
    } else throw new WorkError(400, 'action must be go, approve, retry or cancel');
    await db.query(`UPDATE work_items SET ${set}, updated_at = now() WHERE id = $1`, [item.id, by]);
    await db.query(`INSERT INTO work_item_events (work_item_id, by, event, detail) VALUES ($1,$2,$3,$4)`,
      [item.id, by, action, action === 'approve' ? `Approved change ${item.patch_sha.slice(0, 12)}.` : null]);
    return item.id as string;
  }).then(get);
}
