import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiRequest, splitPrompt } from '../apps/fixer-agent/src/api-request.js';
import { buildQualityPrompt, type ClaimPayload } from '../apps/fixer-agent/src/prompts/quality.js';

const SOURCE = "{\n  key: 'SB-X', name: 'Health answers',\n  steps: [{ action: 'request', url: '{{api}}/health', expected_status: 200, description: 'health' }],\n}";
const claim: ClaimPayload = {
  id: 'p1', case_key: 'SB-X', source_file: 'x.ts',
  source: { case_key: 'SB-X', file: 'x.ts', text: SOURCE, start_line: 1, end_line: 4, file_text: SOURCE },
  failure: null, evidence: [], guidance: { source_of_truth: 'prod', max_diff_lines: 40, atomic_rule: '' },
  rationale_inputs: { source: 'quality_review', focus: 'checkpoints', thin: 3, score: 55, reasons: ['thin'] },
};

test('splitPrompt puts the fixed rules before CASE KEY and loses nothing', () => {
  const prompt = buildQualityPrompt(claim);
  const { system, user } = splitPrompt(prompt);
  assert.ok(user.startsWith('CASE KEY: SB-X'));
  assert.ok(!system.includes('CASE KEY:'));
  assert.ok(system.includes('RULES THAT MUST HOLD'));
  assert.equal(system + '\n' + user, prompt);
});

test('apiRequest caches the system block and sends the case as the user message', () => {
  const req = apiRequest(buildQualityPrompt(claim), 'claude-opus-5-5');
  assert.equal(req.model, 'claude-opus-5-5');
  assert.equal(req.max_tokens, 12000);
  assert.ok(Array.isArray(req.system) && req.system.length === 1);
  const block = (req.system as Array<{ type: string; text: string; cache_control?: unknown }>)[0]!;
  assert.deepEqual(block.cache_control, { type: 'ephemeral' });
  assert.equal(req.messages.length, 1);
  assert.ok(String(req.messages[0]!.content).includes(SOURCE));
});

test('a prompt without the marker is sent whole, with no system field', () => {
  const req = apiRequest('Just a question', 'claude-opus-5-5');
  assert.equal(req.system, undefined);
  assert.equal(req.messages[0]!.content, 'Just a question');
});
