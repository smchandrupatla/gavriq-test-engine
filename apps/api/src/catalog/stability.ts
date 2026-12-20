/**
 * Stability evidence and the mechanical gate for the flaky-case step of the quality loop.
 *
 * A flaky case is one that passes on some runs and fails on others. Most of that is the machine (a page that took too long to
 * open while forty workers shared eight processors), and a case's text cannot fix that. A smaller part is the case itself
 * (it waits a fixed time, it shares an account or a name with another case, it signs in as an administrator and hits the
 * sign-in limit). This module reads the recent results of a case, says which of the two it looks like, and checks that a
 * rewrite aimed at the second kind makes the case steadier WITHOUT making it weaker. See
 * docs/superpowers/specs/2026-12-20-flaky-case-stability-design.md.
 *
 * Pure functions only (tests/stability.test.ts); the database reading is in apps/api/src/quality-review.ts.
 */

import { objectiveOf, objectiveProblem, scoreSource, type GateResult, type ScoreOptions } from './quality-score.js';

export type FailureKind = 'load' | 'rate-limit' | 'sign-in' | 'perf' | 'data' | 'other';
export type CaseFamily = 'sit' | 'generated-gui' | 'catalogue';

/** One result of one case, as the engine stored it. */
export interface RunRow { status: string; message?: string | null; ms?: number | null }

export interface FailureGroup { signature: string; kind: FailureKind; count: number }

export interface StabilitySummary {
  runs: number;
  passed: number;
  failed: number;
  failRate: number;
  /** The failure messages, normalised and grouped, most common first. */
  signatures: FailureGroup[];
  /** True when every failure looks like the machine being busy (a page or answer that did not arrive in time, or a speed limit missed), which no rewrite can fix without checking less. */
  loadOnly: boolean;
  p50PassMs: number | null;
  p50FailMs: number | null;
}

/** Fewest results in the window before a mixed record is believed to be flakiness and not bad luck. */
export const MIN_RUNS = 4;

/** Longest wait a rewrite may give one step, and the longest it may give a whole case. */
export const MAX_STEP_TIMEOUT_MS = 180_000;
export const MAX_CASE_TIMEOUT_S = 900;

/** The message with what changes from run to run taken out, so the same failure groups together. */
export function failureSignature(message: string | null | undefined): string {
  let s = String(message ?? '').toLowerCase();
  s = s.replace(/^\s*\[[a-z]+\]\s*/, '');               // "[chromium] "
  s = s.replace(/\bcall log:.*$/s, '');                  // the browser's own call log is long and differs every time
  s = s.replace(/\b(?:usr|msg|def|run|ses|key|tc|ds|ext|tgt|sys|exec|res)_[0-9a-f]{6,}\b/g, 'ID');
  s = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, 'ID');
  s = s.replace(/\d+(?:\.\d+)?/g, 'N');
  s = s.replace(/\s+/g, ' ').trim();
  return s.slice(0, 150);
}

/**
 * What kind of failure a normalised signature is. Order matters: a sign-in step that timed out is a load problem, not a credential one.
 */
export function failureKind(signature: string): FailureKind {
  const s = signature;
  if (/rate_limited|too many (?:failed sign-in attempts|requests)|try again later/.test(s)) return 'rate-limit';
  if (/sla violated|requests succeeded|error rate|p\d+=/.test(s)) return 'perf';
  if (/timeout|timed out|waiting until|connection terminated|und_err|econnreset|econnrefused|etimedout|fetch failed|socket|target closed|browser has been closed|net::err|navigation/.test(s)) return 'load';
  if (/username, password or code is incorrect|unauthori[sz]ed|invalid (?:credentials|token)|session (?:expired|not found)|expected status \S+ got 40[13]/.test(s)) return 'sign-in';
  if (/expected status|expect_json|expected .* got|got .* wanted|not found|already exists|duplicate|conflict|is not a function|cannot read/.test(s)) return 'data';
  return 'other';
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};

/** Summary of a case's recent results (any order). Skipped, queued, running and cancelled results are not evidence either way and must be left out by the caller. */
export function summariseRuns(rows: RunRow[]): StabilitySummary {
  const passes = rows.filter((r) => r.status === 'passed');
  const fails = rows.filter((r) => r.status !== 'passed');
  const groups = new Map<string, FailureGroup>();
  for (const f of fails) {
    const signature = failureSignature(f.message);
    const g = groups.get(signature);
    if (g) g.count++; else groups.set(signature, { signature, kind: failureKind(signature), count: 1 });
  }
  const signatures = [...groups.values()].sort((a, b) => b.count - a.count || a.signature.localeCompare(b.signature));
  const nums = (rs: RunRow[]) => rs.map((r) => r.ms).filter((m): m is number => typeof m === 'number' && Number.isFinite(m) && m > 0);
  return {
    runs: rows.length, passed: passes.length, failed: fails.length,
    failRate: rows.length ? Math.round((fails.length / rows.length) * 100) / 100 : 0,
    signatures,
    loadOnly: fails.length > 0 && signatures.every(isBusyMachine),
    p50PassMs: median(nums(passes)), p50FailMs: median(nums(fails)),
  };
}

/** A failure that comes from the machine being busy: a page or answer that did not arrive in time, or a speed limit that was missed. */
const isBusyMachine = (g: { kind: FailureKind }): boolean => g.kind === 'load' || g.kind === 'perf';

/** Mixed record with enough runs behind it. A case that only fails is the fix loop's, and one that only passes needs nothing. */
export function isFlaky(s: StabilitySummary, minRuns = MIN_RUNS): boolean {
  return s.runs >= minRuns && s.passed > 0 && s.failed > 0;
}

/** Which part of the catalogue a case belongs to: SIT mirrors and the generated screen cases cannot be rewritten one by one. */
export function familyOf(key: string): CaseFamily {
  if (key.startsWith('SIT-')) return 'sit';
  if (/^SB-E2E-GUI-(?:RESP|SNAP|ELEM|VISUAL)/.test(key)) return 'generated-gui';
  return 'catalogue';
}

// ---- cluster report across a whole population ----

export interface ReportRow { key: string; status: string; message?: string | null }

export interface StabilityReport {
  /** Cases with at least `minRuns` results in the window. */
  measured: number;
  flaky: number;
  alwaysFailing: number;
  byFamily: Record<CaseFamily, { measured: number; flaky: number; alwaysFailing: number }>;
  /** Failure kinds across the flaky cases' failures. */
  byKind: Record<FailureKind, number>;
  /** Share of those failures that look like the machine being busy (timeouts, lost connections, missed speed limits). */
  loadShare: number;
  topSignatures: Array<{ signature: string; kind: FailureKind; failures: number; cases: number; family: CaseFamily | 'mixed' }>;
}

export function buildReport(rows: ReportRow[], minRuns = MIN_RUNS, top = 12): StabilityReport {
  const byCase = new Map<string, ReportRow[]>();
  for (const r of rows) { const a = byCase.get(r.key); if (a) a.push(r); else byCase.set(r.key, [r]); }
  const fam = (): { measured: number; flaky: number; alwaysFailing: number } => ({ measured: 0, flaky: 0, alwaysFailing: 0 });
  const out: StabilityReport = {
    measured: 0, flaky: 0, alwaysFailing: 0, byFamily: { sit: fam(), 'generated-gui': fam(), catalogue: fam() },
    byKind: { load: 0, 'rate-limit': 0, 'sign-in': 0, perf: 0, data: 0, other: 0 }, loadShare: 0, topSignatures: [],
  };
  const sigs = new Map<string, { kind: FailureKind; failures: number; cases: Set<string>; families: Set<CaseFamily> }>();
  let failures = 0;
  for (const [key, rs] of byCase) {
    if (rs.length < minRuns) continue;
    const family = familyOf(key), f = out.byFamily[family];
    const summary = summariseRuns(rs);
    out.measured++; f.measured++;
    if (summary.passed === 0) { out.alwaysFailing++; f.alwaysFailing++; continue; }
    if (!isFlaky(summary, minRuns)) continue;
    out.flaky++; f.flaky++;
    for (const g of summary.signatures) {
      failures += g.count; out.byKind[g.kind] += g.count;
      const e = sigs.get(g.signature) ?? { kind: g.kind, failures: 0, cases: new Set<string>(), families: new Set<CaseFamily>() };
      e.failures += g.count; e.cases.add(key); e.families.add(family); sigs.set(g.signature, e);
    }
  }
  out.loadShare = failures ? Math.round(((out.byKind.load + out.byKind.perf) / failures) * 100) / 100 : 0;
  out.topSignatures = [...sigs.entries()]
    .map(([signature, e]) => ({ signature, kind: e.kind, failures: e.failures, cases: e.cases.size, family: (e.families.size === 1 ? [...e.families][0]! : 'mixed') as CaseFamily | 'mixed' }))
    .sort((a, b) => b.failures - a.failures || a.signature.localeCompare(b.signature)).slice(0, top);
  return out;
}

// ---- the gate ----

/** The literal values a case asserts on. A rewrite that makes a case steadier by loosening what it checks removes one of these. */
export function assertionTokens(text: string): string[] {
  const out: string[] = [];
  const grab = (re: RegExp) => { for (const m of text.matchAll(re)) out.push(`${m[1]}=${m[2]!.trim()}`); };
  grab(/\b(expected_status)\s*:\s*(\[[^\]]*\]|\d+)/g);
  grab(/\b(equals|expected_body_contains|expected_body_not_contains|expect_text|expect_url|expect_title|contains|matches)\s*:\s*((['"`])(?:\\.|(?!\3)[^\\])*\3|-?\d+(?:\.\d+)?|true|false|null)/g);
  return out.sort();
}

/** Numeric limits that may only get tighter or stay: a latency or error-rate limit that is raised makes the case pass by checking less. */
function limits(text: string): Record<string, number> {
  const o: Record<string, number> = {};
  for (const m of text.matchAll(/\b(p\d+_ms|error_rate_pct|max_ms|max_duration_ms)\s*:\s*(\d+(?:\.\d+)?)/g)) o[m[1]!] = Math.max(o[m[1]!] ?? 0, Number(m[2]));
  return o;
}

function timeoutProblem(before: string, after: string): string | null {
  const seen = new Set([...before.matchAll(/\btimeout_?ms\s*:\s*(\d+)/gi)].map((m) => Number(m[1])));
  for (const m of after.matchAll(/\btimeout_?ms\s*:\s*(\d+)/gi)) { const v = Number(m[1]); if (v > MAX_STEP_TIMEOUT_MS && !seen.has(v)) return `a step may wait at most ${MAX_STEP_TIMEOUT_MS / 1000} seconds (the rewrite asks for ${Math.round(v / 1000)})`; }
  const seenS = new Set([...before.matchAll(/\btimeout_?seconds\s*:\s*(\d+)/gi)].map((m) => Number(m[1])));
  for (const m of after.matchAll(/\btimeout_?seconds\s*:\s*(\d+)/gi)) { const v = Number(m[1]); if (v > MAX_CASE_TIMEOUT_S && !seenS.has(v)) return `a case may take at most ${MAX_CASE_TIMEOUT_S / 60} minutes (the rewrite asks for ${Math.round(v / 60)})`; }
  return null;
}

/**
 * Mechanical check on a rewrite meant to steady a flaky case. It must change the case, keep everything the case checks, keep every
 * step and its cleanup, add no fixed wait and no hard-coded id, and stay within sane waits. Whether it is actually steadier is
 * decided by the proving runs, not here.
 */
export function gateStability(beforeText: string, afterText: string, opts: ScoreOptions = {}): GateResult {
  const before = scoreSource(beforeText, {}, opts), after = scoreSource(afterText, {}, opts);
  const fail = (reason: string): GateResult => ({ ok: false, reason, before, after });
  if (!after.metrics.key || after.metrics.key !== before.metrics.key) return fail('the rewrite changed or lost the case key');
  if (afterText.replace(/\s+/g, ' ').trim() === beforeText.replace(/\s+/g, ' ').trim()) return fail('the rewrite changed nothing');
  const objective = objectiveOf(afterText);
  if (objective !== null && objective !== objectiveOf(beforeText)) {
    const problem = objectiveProblem(objective);
    if (problem) return fail(`the rewrite's objective breaks the plain-language rule: ${problem}`);
  }
  if (after.metrics.steps < before.metrics.steps) return fail('the rewrite removed steps');
  if (after.metrics.checkpoints < before.metrics.checkpoints) return fail('the rewrite removed checkpoints');
  if (after.metrics.hardCodedIds > before.metrics.hardCodedIds) return fail('the rewrite added hard-coded record ids');
  if (after.metrics.fixedSleeps > before.metrics.fixedSleeps) return fail('the rewrite added a fixed wait; wait for what the next step needs instead');
  if (before.metrics.hasCleanup && !after.metrics.hasCleanup) return fail('the rewrite removed the cleanup');
  // Nothing the case asserts on may disappear: a case does not become steady by asking less.
  const now = assertionTokens(afterText), had = assertionTokens(beforeText);
  const left = [...now];
  for (const t of had) { const i = left.indexOf(t); if (i < 0) return fail(`the rewrite dropped or loosened a check (${t.slice(0, 80)}); a case is not made steady by checking less`); left.splice(i, 1); }
  const lb = limits(beforeText), la = limits(afterText);
  for (const [k, v] of Object.entries(la)) if (k in lb && v > lb[k]!) return fail(`the rewrite loosened a limit (${k} ${lb[k]} → ${v})`);
  const t = timeoutProblem(beforeText, afterText);
  if (t) return fail(t);
  if (after.score < before.score) return fail('the rewrite lowered the quality score');
  return { ok: true, before, after };
}

/** What the agent sees of the evidence, in plain words (also the text of the pull request line for the case). */
export function describeEvidence(s: StabilitySummary): string {
  const top = s.signatures.slice(0, 3).map((g) => `${g.count}× ${g.kind}: ${g.signature.slice(0, 100)}`).join('; ');
  return `${s.passed} of ${s.runs} recent runs passed, ${s.failed} failed${top ? ` (${top})` : ''}`;
}

