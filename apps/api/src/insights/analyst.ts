/**
 * Quality Insights — the AI analyst.
 *
 * Hands one snapshot (plus the previous review, so the new one can say what
 * moved) to Claude and gets back an Analysis as structured output. Configured by
 * environment: ANTHROPIC_API_KEY (or ANTHROPIC_AUTH_TOKEN) enables it,
 * INSIGHTS_MODEL and INSIGHTS_EFFORT tune it. Without credentials the caller
 * falls back to the built-in rules (analysis.ts).
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { AnalysisSchema, type Analysis, type PreviousReview } from './analysis.js';
import type { Snapshot } from './snapshot.js';
import { INSIGHTS_SYSTEM } from './prompt.js';

export const INSIGHTS_MODEL = process.env.INSIGHTS_MODEL || 'claude-opus-5-5';
type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const EFFORT: Effort = EFFORTS.find((e) => e === process.env.INSIGHTS_EFFORT) ?? 'high';

export function aiAvailable(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

/** The request aiAnalysis sends. The system text does not change between snapshots, so it is a cached block (cookbook: prompt caching). */
export function analystRequest(snapshot: Snapshot, previous: PreviousReview | null, guidance = '') {
  // Claude can decline a request; the server-side fallback re-runs it on Anthropic's recommended substitute.
  const fallback = /^claude-(opus-5|fable-5)/.test(INSIGHTS_MODEL);
  return {
    model: INSIGHTS_MODEL,
    max_tokens: 16000,
    ...(fallback ? { betas: ['server-side-fallback-2026-07-01'] as Anthropic.Beta.AnthropicBeta[], fallbacks: 'default' as const } : {}),
    system: [{ type: 'text' as const, text: guidance ? INSIGHTS_SYSTEM + '\n' + guidance : INSIGHTS_SYSTEM, cache_control: { type: 'ephemeral' as const } }],
    output_config: {
      ...(INSIGHTS_MODEL.includes('haiku') ? {} : { effort: EFFORT }),
      format: betaZodOutputFormat(AnalysisSchema),
    },
    messages: [
      {
        role: 'user' as const,
        content:
          `<snapshot>\n${JSON.stringify(snapshot)}\n</snapshot>\n\n` +
          `<previous_review>\n${previous ? JSON.stringify(previous) : 'none — this is the first review of this application'}\n</previous_review>\n\n` +
          `Write the quality review for ${snapshot.application.name}.`,
      },
    ],
  };
}

export async function aiAnalysis(snapshot: Snapshot, previous: PreviousReview | null, guidance=''): Promise<{ analysis: Analysis; model: string; usage: Record<string, unknown> }> {
  const client = new Anthropic();
  const response = await client.beta.messages.parse(analystRequest(snapshot, previous, guidance));

  if (response.stop_reason === 'refusal') throw new Error('The model declined to write this review');
  if (response.stop_reason === 'max_tokens') throw new Error('The review was cut off before it was complete');
  if (!response.parsed_output) throw new Error('The model returned a review that does not match the expected shape');
  return {
    analysis: response.parsed_output,
    model: response.model,
    usage: {
      input_tokens: response.usage.input_tokens, output_tokens: response.usage.output_tokens,
      cache_read_input_tokens: response.usage.cache_read_input_tokens ?? 0, cache_creation_input_tokens: response.usage.cache_creation_input_tokens ?? 0,
    },
  };
}

/** One line a console user can act on; the SDK's typed errors say which kind of failure it was. */
export function describeAiError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return 'the Anthropic API key was rejected';
  if (err instanceof Anthropic.PermissionDeniedError) return 'the Anthropic API key is not allowed to use this model';
  if (err instanceof Anthropic.NotFoundError) return `model ${INSIGHTS_MODEL} was not found`;
  if (err instanceof Anthropic.RateLimitError) return 'the Anthropic API rate limit was reached';
  if (err instanceof Anthropic.APIConnectionError) return 'the Anthropic API could not be reached';
  if (err instanceof Anthropic.APIError) return `the Anthropic API returned ${err.status ?? 'an error'}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}
