import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { measured, runFixerEval } from '../evals/lib/runner.js';
import { splitOf } from '../evals/lib/split.js';
import type { ModelReply } from '../evals/lib/model.js';
import type { FixerEvalCase } from '../evals/fixer-quality/case.js';
import type { Label } from '../evals/lib/labels.js';

const SOURCE = (key: string) => `{\n  key: '${key}', name: 'Health answers',\n  steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'health' }],\n}`;
const labels: Label[] = ['improve', 'either', 'hold'];
const cases: FixerEvalCase[] = Array.from({ length: 12 }, (_, i) => ({
  id: `SB-R${i}#checkpoints`, case_key: `SB-R${i}`, source_file: 'x.ts', focus: 'checkpoints', before_source: SOURCE(`SB-R${i}`),
  rationale_inputs: { focus: 'checkpoints', thin: 3 }, status: 'applied', reason: null, label: labels[i % 3]!,
}));
const dir = mkdtempSync(path.join(tmpdir(), 'eval-runner-'));
const casesPath = path.join(dir, 'cases.jsonl');
writeFileSync(casesPath, cases.map((c) => JSON.stringify(c)).join('\n') + '\n');
const inDev = cases.filter((c) => splitOf(c.id) === 'dev');
const reply = (text: string, costUsd = 0.1): ModelReply => ({ text, costUsd, model: 'claude-sonnet-5-5', costKind: 'estimate' });
const NO_CHANGE: Record<Label, number> = { improve: 0.25, either: 1, hold: 1 };

test('NO_CHANGE for every case gives the label-weighted mean and the summed cost', async () => {
  const run = await runFixerEval({ split: 'dev', limit: 'all', concurrency: 2, casesPath, call: async () => reply('NO_CHANGE') });
  assert.equal(run.n, inDev.length);
  const want = inDev.reduce((s, c) => s + NO_CHANGE[c.label], 0) / inDev.length;
  assert.ok(Math.abs(run.score - want) < 1e-9, `${run.score} vs ${want}`);
  assert.ok(Math.abs(run.cost_usd - 0.1 * inDev.length) < 1e-9);
  assert.equal(run.cost_kind, 'estimate');
  assert.equal(run.model, 'claude-sonnet-5-5');
  assert.equal(run.by_label.improve?.score, 0.25);
});

test('a call that throws scores that case 0 as an error and the run finishes', async () => {
  const bad = inDev[0]!.case_key;
  const run = await runFixerEval({ split: 'dev', limit: 'all', concurrency: 2, casesPath,
    call: async (prompt) => { if (prompt.includes(`CASE KEY: ${bad}\n`)) throw new Error('claude timed out after 180000 ms'); return reply('NO_CHANGE'); } });
  const c = run.cases.find((x) => x.id === inDev[0]!.id)!;
  assert.equal(c.outcome, 'error');
  assert.equal(c.points, 0);
  assert.match(c.reason, /timed out/);
  assert.equal(run.cases.length, inDev.length);
  assert.equal(run.errors, 1);
  // A failed call says nothing about the prompt, so it is not shown to the proposer as "what went wrong".
  assert.ok(!run.worst.some((w) => w.id === c.id));
  assert.equal(measured(run), inDev.length >= 10);
});

test('a run where most calls fail is not a measurement', async () => {
  const run = await runFixerEval({ split: 'dev', limit: 'all', concurrency: 2, casesPath, call: async () => { throw new Error('rate limited'); } });
  assert.equal(run.errors, inDev.length);
  assert.equal(measured(run), false);
});

test('a fixer run counts outcomes, invented values and the mean quality gain', async () => {
  const rewrite = (prompt: string) => {
    const key = /CASE KEY: (\S+)/.exec(prompt)![1]!;
    return SOURCE(key).replace('expected_status: 200,', "expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }],");
  };
  const run = await runFixerEval({ split: 'dev', limit: 'all', concurrency: 2, casesPath,
    call: async (prompt) => reply(prompt.includes(`CASE KEY: ${inDev[0]!.case_key}\n`) ? 'NO_CHANGE' : rewrite(prompt)) });
  assert.deepEqual(run.outcomes, { no_change: 1, rewrite: inDev.length - 1 });
  assert.equal(run.invented, inDev.length - 1);
  assert.ok(run.mean_gain! > 0);
});

test('never more calls in flight than the concurrency', async () => {
  let now = 0, peak = 0;
  await runFixerEval({ split: 'dev', limit: 'all', concurrency: 2, casesPath, call: async () => {
    now++; peak = Math.max(peak, now); await new Promise((r) => setTimeout(r, 5)); now--; return reply('NO_CHANGE');
  } });
  assert.equal(peak, 2);
});

test('the limit samples that many cases', async () => {
  const run = await runFixerEval({ split: 'dev', limit: 3, concurrency: 1, casesPath, call: async () => reply('NO_CHANGE') });
  assert.equal(run.n, 3);
  assert.ok(run.worst.length <= 5);
});
