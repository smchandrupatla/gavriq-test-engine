/**
 * One way for evals and the prompt-research loop to ask Claude, the same way the fixer agent does: `claude -p` on the
 * host login (no --model, so it gets the model production gets), or the Anthropic SDK when ANTHROPIC_API_KEY is set.
 * On the CLI path the cost is the CLI's estimate at list prices, not money spent; with a key it is what the API bills.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { resolveClaudeBin } from '../../apps/fixer-agent/src/claude-bin.js';

export interface ModelReply { text: string; costUsd: number; model: string; costKind: 'estimate' | 'billed' }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function parseCliJson(stdout: string): ModelReply {
  const j = JSON.parse(stdout) as { is_error?: boolean; result?: unknown; total_cost_usd?: number; modelUsage?: Record<string, { costUSD?: number }> };
  if (j.is_error || typeof j.result !== 'string') throw new Error(`claude reported an error: ${String(j.result ?? 'no result').slice(0, 300)}`);
  const usage = Object.entries(j.modelUsage ?? {});
  const model = usage.length ? usage.reduce((a, b) => ((b[1].costUSD ?? 0) > (a[1].costUSD ?? 0) ? b : a))[0] : 'unknown';
  return { text: j.result, costUsd: Number(j.total_cost_usd) || 0, model, costKind: 'estimate' };
}

/** Dollars per million tokens: input, output, cache read. A cache write costs 1.25 x input. */
const PRICES: Record<string, [number, number, number]> = {
  'claude-opus-5-5': [4, 20, 0.2],
  'claude-sonnet-5-5': [2, 10, 0.1],
  'claude-haiku-5-5': [0.1, 0.5, 0.01],
};

export function costFromUsage(model: string, usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }): number {
  const p = PRICES[model];
  // Without a price the spending limit would count this reply as free, so a billed run refuses it.
  if (!p) throw new Error(`no price for ${model}: add it to PRICES in evals/lib/model.ts before a billed run`);
  const [input, output, read] = p;
  return (usage.input_tokens * input + usage.output_tokens * output + (usage.cache_read_input_tokens ?? 0) * read
    + (usage.cache_creation_input_tokens ?? 0) * input * 1.25) / 1e6;
}

export async function callModel(prompt: string, opts: { system?: string; timeoutMs?: number } = {}): Promise<ModelReply> {
  const timeoutMs = opts.timeoutMs ?? 180_000;
  if (process.env.ANTHROPIC_API_KEY) {
    const model = process.env.TEST_IMPROVEMENT_MODEL || 'claude-opus-5-5';
    const response = await new Anthropic().messages.create({
      model, max_tokens: 12000,
      ...(opts.system ? { system: [{ type: 'text' as const, text: opts.system, cache_control: { type: 'ephemeral' as const } }] } : {}),
      messages: [{ role: 'user', content: prompt }],
    }, { signal: AbortSignal.timeout(timeoutMs) });
    if (response.stop_reason === 'refusal') throw new Error('the model declined');
    const text = response.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('\n');
    return { text, costUsd: costFromUsage(response.model, response.usage), model: response.model, costKind: 'billed' };
  }
  const bin = resolveClaudeBin();
  const args = ['-p', '--output-format', 'json', ...(opts.system ? ['--system-prompt', opts.system] : [])];
  return new Promise((resolve, reject) => {
    // Prompt on stdin, as the fixer does: an argument is split at spaces by the Windows shell and long prompts overflow it.
    const child = spawn(bin, args, { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], shell: process.platform === 'win32' && !/\.exe$/i.test(bin) });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`claude timed out after ${timeoutMs} ms`)); }, timeoutMs);
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
    child.stdout.on('data', (d) => (out += String(d)));
    child.stderr.on('data', (d) => (err += String(d)));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      try { resolve(parseCliJson(out)); } catch (e) {
        reject(new Error(code ? `claude exited ${code}: ${(err || out).slice(0, 300)}` : (e as Error).message));
      }
    });
  });
}
