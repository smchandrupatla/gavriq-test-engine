/**
 * Quality scorecard for a catalogue case, computed from the case's own source text (the object literal in
 * apps/api/src/catalog/*.ts), so it works for every case that has a catalogue source and needs no running stack.
 *
 * The continuous quality loop (scripts/quality-loop.mjs) uses it three ways: to pick the weakest passing cases first,
 * to tell the host agent which dimension to improve, and as a mechanical gate on a proposed rewrite (a rewrite must
 * measurably improve the score and must not lose checkpoints). See
 * docs/superpowers/specs/2026-12-20-continuous-case-quality-design.md.
 */

import { findJargon } from './plain-language.js';

export type QualityFocus = 'checkpoints' | 'atomicity' | 'speed';

export interface SourceMetrics {
  key: string | null;
  steps: number;
  /** Assertions the case makes: each expect_json path, each expected_* / expect_* field, each assert_* action. */
  checkpoints: number;
  /** Steps that make no assertion of their own (a navigation or a setup call is fine; a case with no checkpoint at all is not). */
  stepsWithoutCheckpoint: number;
  /** True when the only things checked are HTTP status codes. */
  statusOnly: boolean;
  /** Requests that change something (POST/PUT/PATCH/DELETE other than a sign-in or a preview). */
  writes: number;
  fixedSleeps: number;
  hardCodedIds: number;
  createsWithoutCleanup: boolean;
  acknowledgedNonAtomic: boolean;
  hasCleanup: boolean;
}

export interface QualityStats {
  /** Median duration of recent runs in milliseconds, when known. */
  p50Ms?: number | null;
}

export interface Scorecard {
  score: number;
  focus: QualityFocus | null;
  /** Points lost per dimension, so the agent and the report can say why. */
  deductions: Record<QualityFocus, number>;
  reasons: string[];
  metrics: SourceMetrics;
}

/** A case with fewer checkpoints than this is thin. The loop raises it round by round (3, then 5, then 7), so it never runs out of work. */
export const THIN = 3;

export interface ScoreOptions { thin?: number }

/** At or above this a case is left alone. */
export const GOOD_ENOUGH = 90;

const HARD_CODED_ID = /\b(?:usr|msg|def|run|ses|key|tc|ds|ext|tgt|sys)_[0-9a-f]{12,}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const NON_PERSISTING_LEAF = /\/(preview|randomize|randomise|dryrun|dry-run|simulate|dummy|invalidate|validate|validate-markdown|parse|connectivity-check|health|ping|clear-data|clear|export|logout|refresh|generate|build|describe|login)(?:[?#'"`]|$)/i;

/** Text of the array value of `field: [ ... ]`, split into its top-level elements. Strings, template literals and comments are skipped. */
export function arrayElements(text: string, field: string): string[] {
  const m = new RegExp(`(?:^|[\\s,{])${field}\\s*:\\s*\\[`).exec(text);
  if (!m) return [];
  let i = m.index + m[0].length;
  const out: string[] = [];
  let depth = 0, start = -1;
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i + 2); if (i < 0) break; i++; continue; }
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      for (i++; i < text.length && text[i] !== q; i++) if (text[i] === '\\') i++;
      continue;
    }
    if (c === '{' || c === '[' || c === '(') { if (depth === 0 && c === '{') start = i; depth++; continue; }
    if (c === '}' || c === ')') { depth--; if (depth === 0 && c === '}' && start >= 0) { out.push(text.slice(start, i + 1)); start = -1; } continue; }
    if (c === ']') { if (depth === 0) break; depth--; }
  }
  return out;
}

/** Number of values in `expect_json: [ ... ]` of one step (each entry is one checked field). */
function expectJsonEntries(step: string): number {
  const m = /expect_json\s*:\s*\[/.exec(step);
  if (!m) return 0;
  const els = arrayElements(step.slice(m.index), 'expect_json');
  return els.length || 1;
}

export function measureSource(text: string): SourceMetrics {
  const key = /\bkey\s*:\s*['"`]([^'"`]+)['"`]/.exec(text)?.[1] ?? null;
  const steps = arrayElements(text, 'steps');
  const cleanup = arrayElements(text, 'cleanupSteps');
  let checkpoints = 0, without = 0, statusChecks = 0, otherChecks = 0, sleeps = 0, persistingWrites = 0, creates = 0;
  for (const s of steps) {
    let here = 0;
    const jsonN = expectJsonEntries(s);
    here += jsonN; otherChecks += jsonN;
    for (const k of ['expected_body_contains', 'expected_body_not_contains', 'expect_status', 'expect_headers', 'expect_by_status', 'expect_text', 'expect_url', 'expect_visible', 'expect_title']) {
      if (new RegExp(`\\b${k}\\s*:`).test(s)) { here++; otherChecks++; }
    }
    if (/\bexpected_status\s*:/.test(s)) { here++; statusChecks++; }
    if (/\baction\s*:\s*['"`](?:agent_)?assert[a-z_]*['"`]/.test(s)) { here++; otherChecks++; }
    // A wait that only waits for something to appear (wait_for) also proves it appeared; count it as half a check by counting it once.
    if (/\baction\s*:\s*['"`]wait_for(?:_hidden)?['"`]/.test(s)) { here++; otherChecks++; }
    checkpoints += here;
    if (!here) without++;
    const wait = /\baction\s*:\s*['"`]wait['"`][^}]*?\b(?:ms|milliseconds|delay_ms)\s*:\s*(\d+)/.exec(s);
    if (wait && Number(wait[1]) >= 1000) sleeps++;
    const method = /\bmethod\s*:\s*['"`](POST|PUT|PATCH)['"`]/.exec(s);
    const url = /\burl\s*:\s*(['"`])([^'"`]*)\1/.exec(s)?.[2] || '';
    if ((method || /\bmethod\s*:\s*['"`]DELETE['"`]/.test(s)) && !NON_PERSISTING_LEAF.test(url)) { persistingWrites++; if (method) creates++; }
  }
  const note = /atomicityNote\s*:\s*\{[^}]*reason\s*:\s*['"`]([a-z-]+)['"`]/.exec(text)?.[1];
  const ids = text.match(HARD_CODED_ID)?.length ?? 0;
  return {
    key, steps: steps.length, checkpoints, stepsWithoutCheckpoint: without,
    statusOnly: checkpoints > 0 && otherChecks === 0 && statusChecks > 0,
    writes: persistingWrites, fixedSleeps: sleeps, hardCodedIds: ids,
    createsWithoutCleanup: creates > 0 && cleanup.length === 0 && !note,
    acknowledgedNonAtomic: note === 'pending-split' || note === 'pending-cleanup',
    hasCleanup: cleanup.length > 0,
  };
}

export function scoreSource(text: string, stats: QualityStats = {}, opts: ScoreOptions = {}): Scorecard {
  const metrics = measureSource(text);
  const thin = opts.thin ?? THIN;
  const d: Record<QualityFocus, number> = { checkpoints: 0, atomicity: 0, speed: 0 };
  const reasons: string[] = [];
  if (metrics.steps > 0) {
    if (metrics.checkpoints === 0) { d.checkpoints += 40; reasons.push('the case never checks a result'); }
    else if (metrics.statusOnly) { d.checkpoints += 20; reasons.push('it checks only status codes, not what came back'); }
    else if (metrics.checkpoints < thin) { d.checkpoints += Math.min(30, 5 * (thin - metrics.checkpoints)); reasons.push(`only ${metrics.checkpoints} checkpoint(s); a thorough case checks at least ${thin}`); }
    if (metrics.checkpoints > 0 && metrics.checkpoints < metrics.writes) { d.checkpoints += 10; reasons.push('it changes more than it checks'); }
  }
  if (metrics.hardCodedIds) { d.atomicity += Math.min(30, 15 * metrics.hardCodedIds); reasons.push(`${metrics.hardCodedIds} hard-coded record id(s) the case did not create`); }
  if (metrics.acknowledgedNonAtomic) { d.atomicity += 25; reasons.push('the case itself says it is not yet atomic'); }
  // createsWithoutCleanup is reported but not scored: the engine attaches cleanups for most creations when the catalogue is seeded
  // (catalog/user-pool.ts autoAttachCleanups), which a text reading cannot see; scripts/audit-case-atomicity.mts is the authority on it.
  if (metrics.fixedSleeps) { d.speed += Math.min(20, 5 * metrics.fixedSleeps); reasons.push(`${metrics.fixedSleeps} fixed wait(s) instead of waiting for the screen or answer`); }
  if (stats.p50Ms && stats.p50Ms > 120_000) { d.speed += 10; reasons.push('a run takes over two minutes'); }
  const total = d.checkpoints + d.atomicity + d.speed;
  const focus = (Object.keys(d) as QualityFocus[]).sort((a, b) => d[b] - d[a])[0];
  return { score: Math.max(0, 100 - total), focus: total > 0 ? focus ?? null : null, deductions: d, reasons, metrics };
}

/** The case's objective as written in its source (a plain string literal), or null when there is none. */
export function objectiveOf(text: string): string | null {
  const m = /\bobjective\s*:\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/.exec(text);
  return m ? m[2]!.replace(/\\n/g, ' ').replace(/\\(['"`\\])/g, '$1') : null;
}

/** Longest objective the plain-language rule allows (tests/plain-language-catalog.test.ts enforces the same limit on the whole catalogue). */
export const OBJECTIVE_MAX = 520;

/** The first plain-language rule an objective breaks, or null. Same rules as tests/plain-language-catalog.test.ts. */
export function objectiveProblem(objective: string): string | null {
  const o = objective.trim();
  if (o.length < 25) return 'it is too short to explain anything';
  if (o.length > OBJECTIVE_MAX) return `it is an essay (${o.length} characters; keep it to ${OBJECTIVE_MAX - 20} or fewer and put the detail in the steps)`;
  if (!/^[A-Z"“]/.test(o)) return 'it should start with a capital letter';
  if (!/[.!?…)]$/.test(o)) return 'it should end as a sentence';
  const jargon = findJargon(o);
  return jargon ? `it contains ${jargon}` : null;
}

export interface GateResult { ok: boolean; reason?: string; before: Scorecard; after: Scorecard }

/** Mechanical check on a proposed rewrite: it must keep the key, lose nothing, and measurably improve. */
export function gateRewrite(beforeText: string, afterText: string, stats: QualityStats = {}, opts: ScoreOptions = {}): GateResult {
  const before = scoreSource(beforeText, stats, opts), after = scoreSource(afterText, stats, opts);
  const fail = (reason: string): GateResult => ({ ok: false, reason, before, after });
  if (!after.metrics.key || after.metrics.key !== before.metrics.key) return fail('the rewrite changed or lost the case key');
  // A rewrite may not make the objective harder to read. One it leaves alone is not judged here (older cases are cleaned up separately).
  const objective = objectiveOf(afterText);
  if (objective !== null && objective !== objectiveOf(beforeText)) {
    const problem = objectiveProblem(objective);
    if (problem) return fail(`the rewrite's objective breaks the plain-language rule: ${problem}`);
  }
  if (after.metrics.steps < before.metrics.steps) return fail('the rewrite removed steps');
  if (after.metrics.checkpoints < before.metrics.checkpoints) return fail('the rewrite removed checkpoints');
  if (after.metrics.hardCodedIds > before.metrics.hardCodedIds) return fail('the rewrite added hard-coded record ids');
  if (before.metrics.hasCleanup && !after.metrics.hasCleanup) return fail('the rewrite removed the cleanup');
  if (after.score <= before.score && after.metrics.checkpoints <= before.metrics.checkpoints) return fail('no measurable improvement (same score, same checkpoints)');
  return { ok: true, before, after };
}
