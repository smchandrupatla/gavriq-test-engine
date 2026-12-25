import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costFromUsage, parseCliJson } from '../evals/lib/model.js';

// Shape of `claude -p --output-format json` as of Claude Code 2.1.353 (checked 2026-12-24): the CLI also spends a little on
// a helper model, so the answer's model is the one with the highest cost, not the first listed.
const SUCCESS = JSON.stringify({
  type: 'result', is_error: false, result: 'NO_CHANGE', total_cost_usd: 0.0969,
  modelUsage: {
    'claude-haiku-5-5': { outputTokens: 15, costUSD: 0.0001 },
    'claude-sonnet-5-5': { outputTokens: 4, costUSD: 0.0747 },
  },
});

test('a successful reply gives the text, the estimated cost and the model that answered', () => {
  assert.deepEqual(parseCliJson(SUCCESS), { text: 'NO_CHANGE', costUsd: 0.0969, model: 'claude-sonnet-5-5', costKind: 'estimate' });
});

test('a reply with no model usage names the model unknown', () => {
  assert.equal(parseCliJson(JSON.stringify({ is_error: false, result: 'x', total_cost_usd: 0 })).model, 'unknown');
});

test('an error reply throws with what the CLI said', () => {
  assert.throws(() => parseCliJson(JSON.stringify({ is_error: true, result: 'Credit balance is too low', total_cost_usd: 0 })), /claude reported an error: Credit balance is too low/);
});

test('a reply with no text throws', () => {
  assert.throws(() => parseCliJson(JSON.stringify({ is_error: false, total_cost_usd: 0 })), /claude reported an error/);
});

test('output that is not JSON throws', () => {
  assert.throws(() => parseCliJson('Error: not logged in'));
});

test('API cost follows the price list', () => {
  assert.equal(costFromUsage('claude-opus-5-5', { input_tokens: 1e6, output_tokens: 1e6 }), 24);
  assert.equal(costFromUsage('claude-opus-5-5', { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6 }), 24.2);
  assert.equal(costFromUsage('claude-opus-5-5', { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1e6 }), 5);
  // A billed reply from a model with no price would make the spending limit blind, so it is refused.
  assert.throws(() => costFromUsage('some-other-model', { input_tokens: 1e6, output_tokens: 1e6 }), /no price for some-other-model/);
});
