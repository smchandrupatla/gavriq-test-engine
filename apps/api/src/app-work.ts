/**
 * What the engine's workers may do to an application's own code (docs/APP-WORK.md).
 *
 * One entry per application in config/app-work.json, read by the engine (what it hands out) and by the builder (what it
 * runs). It is a file and not an API on purpose: it names the commands that run on the owner's machine and the folders a
 * worker may change, so it changes only through a reviewed check-in. Every application is off until its entry says
 * otherwise, and an application that has rules in config/gpw.json also needs `apply_source` among its actions there.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { authorize, isOnboarded, modelGuidance } from './gpw-context.js';

const text = z.string().trim().min(1).max(200);
const command = z.array(z.string().min(1).max(300)).min(1).max(30);
const pattern = text.refine((p) => !p.startsWith('/') && !p.split('/').includes('..') && !/^[A-Za-z]:/.test(p), 'must be a path inside the repository');

export const workPolicy = z.strictObject({
  enabled: z.boolean().default(false),
  /** direct: check in to `branch` once the checks pass (owner decision, 2026-12-26). ask: hold the finished change for a person's OK. */
  delivery: z.enum(['direct', 'ask']).default('direct'),
  /** A second agent, which did not write the change, reads it and must agree before the check-in. It uses more of the Claude plan. */
  second_check: z.boolean().default(true),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  branch: z.string().regex(/^(?!-)[\w./-]{1,100}$/).default('main'),
  /** Files a worker may change, and files that are tests. Tests may be added, never changed. `*` and `**` work. */
  source: z.array(pattern).min(1).max(50),
  tests: z.array(pattern).min(1).max(50),
  protected: z.array(pattern).max(100).default([]),
  setup: z.array(command).max(10).default([]),
  checks: z.array(command).min(1).max(20),
  check_minutes: z.number().int().min(1).max(180).default(45),
  /** Names of environment variables the checks need. Nothing else of the machine's environment reaches them. */
  pass_env: z.array(z.string().regex(/^[A-Z][A-Z0-9_]*$/)).max(30).default([]),
  max_files: z.number().int().min(1).max(100).default(12),
  max_lines: z.number().int().min(1).max(5000).default(600),
  attempts: z.number().int().min(1).max(5).default(2),
  /** wait: proved by the next pass of the case. rerun: run it at once. deploy: deploy `environment`, then run it. */
  after_checkin: z.enum(['wait', 'rerun', 'deploy']).default('wait'),
  environment: text.optional(),
  jira: z.strictObject({
    project: z.string().regex(/^[A-Z][A-Z0-9_]+$/),
    /** Only issues that carry this label are taken. null takes every open issue of `types` in the project. */
    label: z.string().regex(/^[\w-]{1,100}$/).nullable(),
    types: z.array(z.string().regex(/^[\w -]{1,50}$/)).min(1).max(10).default(['Bug', 'Task']),
    in_progress: text.default('In Progress'),
    review: text.default('In Review'),
  }).optional(),
}).refine((p) => p.after_checkin === 'wait' || p.environment, 'after_checkin rerun or deploy needs an environment');
export type WorkPolicy = z.infer<typeof workPolicy>;

const defaultFile = fileURLToPath(new URL('../../../config/app-work.json', import.meta.url));

/** Every application's entry. Throws with the reason when the file or one entry is wrong: then nothing is handed out. */
export async function readWorkPolicies(file = process.env.APP_WORK_FILE || defaultFile): Promise<Record<string, WorkPolicy>> {
  const raw = JSON.parse(await readFile(resolve(file), 'utf8')) as Record<string, unknown>;
  const out: Record<string, WorkPolicy> = {};
  const boards = new Map<string, string>();
  for (const [app, value] of Object.entries(raw)) {
    const parsed = workPolicy.safeParse(value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(`config/app-work.json, ${app}: ${issue?.path.join('.') || 'entry'} ${issue?.message}`);
    }
    out[app] = parsed.data;
    const { enabled, jira } = parsed.data;
    if (!enabled || !jira) continue;
    // One issue must belong to one application, or two workers would fix it in two repositories.
    for (const board of jira.label === null ? [jira.project + ':'] : [jira.project + ':', jira.project + ':' + jira.label]) {
      const other = boards.get(board) ?? (jira.label === null ? [...boards].find(([k]) => k.startsWith(board))?.[1] : undefined);
      if (other) throw new Error(`config/app-work.json: ${other} and ${app} take the same Jira issues (${jira.project}); give each its own label`);
    }
    boards.set(`${jira.project}:${jira.label ?? ''}`, app);
  }
  return out;
}

export type WorkDecision = { ok: true; policy: WorkPolicy; guidance: string | null } | { ok: false; reason: string };

/** May a worker change this application's code now: its entry is on, and its own rules (when it has any) allow it. */
export async function mayWorkOn(application: string, policy: WorkPolicy | undefined): Promise<WorkDecision> {
  if (!policy) return { ok: false, reason: `${application} has no entry in config/app-work.json.` };
  if (!policy.enabled) return { ok: false, reason: `Code work is switched off for ${application}.` };
  if (!(await isOnboarded(application))) return { ok: true, policy, guidance: null };
  const decision = await authorize(application, 'apply_source');
  if (!decision.ok) return { ok: false, reason: decision.error };
  return { ok: true, policy, guidance: modelGuidance(decision.context) };
}
