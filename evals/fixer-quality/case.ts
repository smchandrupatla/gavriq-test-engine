/** One fixer-quality eval case: a past quality-review proposal, labelled by what really happened to it. */
import type { ClaimPayload } from '../../apps/fixer-agent/src/prompts/quality.js';
import type { Label } from '../lib/labels.js';

export interface FixerEvalCase {
  /** case_key + '#' + focus */
  id: string;
  case_key: string;
  source_file: string;
  focus: string;
  before_source: string;
  rationale_inputs: Record<string, unknown>;
  status: string;
  reason: string | null;
  label: Label;
  /** For an applied proposal, the rewrite that survived three real runs: values it uses were proven, not invented. */
  proven_after?: string;
}

/** The fixer's diff cap today (fix_proposals stores none per proposal). */
export const DEFAULT_MAX_DIFF_LINES = 400;

/** The claim the fixer would have been given for this case; max_diff_lines is not stored on proposals, so the current cap is used. */
export function claimFor(c: FixerEvalCase, maxDiffLines = DEFAULT_MAX_DIFF_LINES): ClaimPayload {
  return {
    id: c.id, case_key: c.case_key, source_file: c.source_file,
    source: { case_key: c.case_key, file: c.source_file, text: c.before_source, start_line: 1, end_line: c.before_source.split('\n').length, file_text: c.before_source },
    failure: null, evidence: [],
    guidance: { source_of_truth: 'Sand Bench production', max_diff_lines: maxDiffLines, atomic_rule: '' },
    rationale_inputs: { ...c.rationale_inputs, source: 'quality_review', focus: c.focus } as ClaimPayload['rationale_inputs'],
  };
}
