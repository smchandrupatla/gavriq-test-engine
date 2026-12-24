/**
 * The request the fixer sends when it uses the Anthropic API instead of `claude -p`. The fixed rules of every prompt come
 * before the line `CASE KEY:` and the case after it, so the rules go in a cached system block and only the case is new on
 * each call (cookbook: prompt caching). The `claude -p` path sends the prompt unchanged.
 */
import type Anthropic from '@anthropic-ai/sdk';

const MARKER = '\nCASE KEY:';

export function splitPrompt(prompt: string): { system: string; user: string } {
  const at = prompt.indexOf(MARKER);
  if (at < 0) return { system: '', user: prompt };
  return { system: prompt.slice(0, at), user: prompt.slice(at + 1) };
}

export function apiRequest(prompt: string, model: string): Anthropic.MessageCreateParamsNonStreaming {
  const { system, user } = splitPrompt(prompt);
  return {
    model,
    max_tokens: 12000,
    ...(system ? { system: [{ type: 'text' as const, text: system, cache_control: { type: 'ephemeral' as const } }] } : {}),
    messages: [{ role: 'user', content: user }],
  };
}
