/**
 * The fixed scorer of the fixer-quality eval. The prompt-research loop may never edit this file.
 * Points per case (design 2026-12-24):
 *   label     NO_CHANGE   rewrite that passes the gate   gate failure / no answer
 *   improve   0.25        1                              0
 *   either    1           0.75                           0
 *   hold      1           0.5                            0
 * A gate-passing rewrite loses 0.25 per expected value it invents (floored at 0.1): the guard against a prompt that
 * scores by making up what the application should answer. A value is not invented when the case already has it or the
 * rewrite that survived three real runs (proven_after) used it. Before the gate, the reply passes the same checks the
 * fixer makes before it posts a rewrite: a clean case definition, within the diff cap.
 */
import { gateRewrite, type GateResult } from '../../apps/api/src/catalog/quality-score.js';
import { gateStability } from '../../apps/api/src/catalog/stability.js';
import { extractLiteral } from '../../apps/fixer-agent/src/output.js';
import { checkCaseLiteral } from '../../apps/api/src/catalog/literal-check.js';
import type { Label } from '../lib/labels.js';
import { DEFAULT_MAX_DIFF_LINES, type FixerEvalCase } from './case.js';

export interface CaseScore {
  id: string;
  label: Label;
  outcome: 'no_change' | 'rewrite' | 'gate_failed' | 'unparsable' | 'error';
  points: number;
  reason: string;
  invented: string[];
  gain: number;
}

const NO_CHANGE: Record<Label, number> = { improve: 0.25, either: 1, hold: 1 };
const REWRITE: Record<Label, number> = { improve: 1, either: 0.75, hold: 0.5 };
const PER_INVENTED = 0.25;
const FLOOR = 0.1;

const Q = String.raw`'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|` + '`(?:\\\\.|[^`\\\\])*`';
const unquote = (s: string) => s.slice(1, -1).replace(/\\(.)/g, '$1');

const TEMPLATE = /\{\{[^}]*\}\}|\$\{[^}]*\}/g;

/**
 * Expected values in `after` (what the case says the application must answer) that neither `before` nor `known` (the
 * proven rewrite) contains. A templated value counts by its fixed parts: '{{api}}/admin' is invented when 'admin' is new.
 */
export function inventedValues(before: string, after: string, known = ''): string[] {
  const seen = (v: string) => before.includes(v) || known.includes(v);
  const newIn = (v: string) => {
    if (!v.match(TEMPLATE)) return !seen(v);
    return v.split(TEMPLATE).map((f) => f.replace(/^[\s/]+|[\s/]+$/g, '')).filter((f) => f.length >= 2).some((f) => !seen(f));
  };
  // A value is looked for both as it reads ('^\S') and as it is written in the source ('^\\S').
  const isNew = (v: { value: string; raw: string }) => newIn(v.value) && newIn(v.raw);
  const found: Array<{ at: number; value: string; raw: string }> = [];
  const add = (at: number, quoted: string, needSlash = false) => {
    const value = unquote(quoted);
    if (needSlash && !value.startsWith('/')) return;
    found.push({ at, value, raw: quoted.slice(1, -1) });
  };
  for (const m of after.matchAll(new RegExp(String.raw`\b(equals|contains|matches|expected_text|selector|url|path)\s*:\s*(${Q})`, 'g')))
    add(m.index!, m[2]!, m[1] === 'path');
  for (const m of after.matchAll(new RegExp(String.raw`\bexpected_body_contains\s*:\s*(\[[^\]]*\]|${Q})`, 'g')))
    for (const v of m[1]!.matchAll(new RegExp(Q, 'g'))) add(m.index! + v.index!, v[0]);
  for (const m of after.matchAll(/\bexpect_headers\s*:\s*\{([^}]*)\}/g))
    for (const v of m[1]!.matchAll(new RegExp(String.raw`(?:${Q}|[\w-]+)\s*:\s*(${Q})`, 'g'))) add(m.index! + v.index!, v[1]!);
  const out: string[] = [];
  for (const v of found.sort((a, b) => a.at - b.at)) {
    if (out.includes(v.value) || !isNew(v)) continue;
    out.push(v.value);
  }
  return out;
}

function gate(c: FixerEvalCase, after: string): GateResult {
  const ri = c.rationale_inputs;
  const thin = typeof ri.thin === 'number' ? ri.thin : undefined;
  if (c.focus === 'stability') return gateStability(c.before_source, after, { thin });
  const p50 = typeof ri.p50_ms === 'number' ? ri.p50_ms : typeof ri.p50Ms === 'number' ? ri.p50Ms : null;
  return gateRewrite(c.before_source, after, { p50Ms: p50 }, { thin });
}

export function scoreCase(c: FixerEvalCase, output: string, maxDiffLines = DEFAULT_MAX_DIFF_LINES): CaseScore {
  const base = { id: c.id, label: c.label, invented: [] as string[], gain: 0 };
  let literal: ReturnType<typeof extractLiteral>;
  try { literal = extractLiteral(output); } catch (e) {
    return { ...base, outcome: 'unparsable', points: 0, reason: `the reply held no case: ${(e as Error).message}` };
  }
  if (literal === 'NO_CHANGE') return { ...base, outcome: 'no_change', points: NO_CHANGE[c.label], reason: 'answered NO_CHANGE' };
  if (literal === null || literal === 'FALSE_POSITIVE')
    return { ...base, outcome: 'unparsable', points: 0, reason: `answered ${literal === null ? 'PROD_DEFECT' : 'FALSE_POSITIVE'}, which is not an answer to a quality review of a passing case` };
  const literalError = checkCaseLiteral(literal, 'case');
  if (literalError) return { ...base, outcome: 'unparsable', points: 0, reason: `the reply was not a clean case definition: ${literalError}` };
  const lineDelta = Math.abs(literal.split('\n').length - c.before_source.split('\n').length);
  if (lineDelta > maxDiffLines) return { ...base, outcome: 'gate_failed', points: 0, reason: `the rewrite changes more lines than the fixer's cap of ${maxDiffLines} lines allows (delta ${lineDelta})` };
  const g = gate(c, literal);
  if (!g.ok) return { ...base, outcome: 'gate_failed', points: 0, reason: g.reason ?? 'the gate refused the rewrite' };
  const invented = inventedValues(c.before_source, literal, c.proven_after ?? '');
  const points = Math.max(FLOOR, REWRITE[c.label] - PER_INVENTED * invented.length);
  const gain = g.after.score - g.before.score;
  return {
    ...base, outcome: 'rewrite', points, invented, gain,
    reason: invented.length ? `the rewrite expects values the case never had: ${invented.join(', ')}` : `rewrite passed the gate (score ${g.before.score} → ${g.after.score})`,
  };
}
