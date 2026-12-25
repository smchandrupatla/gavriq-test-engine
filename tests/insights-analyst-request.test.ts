import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analystRequest } from '../apps/api/src/insights/analyst.js';
import { INSIGHTS_SYSTEM } from '../apps/api/src/insights/prompt.js';
import type { Snapshot } from '../apps/api/src/insights/snapshot.js';

const snapshot = { application: { key: 'sandbench', name: 'Sand Bench' }, kpis: {} } as unknown as Snapshot;

type Block = { type: string; text: string; cache_control?: unknown };

test('the analyst system prompt is one cached block', () => {
  const req = analystRequest(snapshot, null);
  const system = req.system as Block[];
  assert.equal(system.length, 1);
  assert.equal(system[0]!.text, INSIGHTS_SYSTEM);
  assert.deepEqual(system[0]!.cache_control, { type: 'ephemeral' });
});

test('guidance is appended to the cached system text', () => {
  const system = analystRequest(snapshot, null, 'G').system as Block[];
  assert.ok(system[0]!.text.endsWith('\nG'));
  assert.ok(system[0]!.text.startsWith(INSIGHTS_SYSTEM));
});

test('the user message carries the snapshot and says when there is no previous review', () => {
  const req = analystRequest(snapshot, null);
  const content = String(req.messages[0]!.content);
  assert.match(content, /<snapshot>/);
  assert.match(content, /none — this is the first review/);
  assert.match(content, /Write the quality review for Sand Bench\./);
});

test('the refusal fallback stays on for the default model', () => {
  const req = analystRequest(snapshot, null) as { fallbacks?: unknown; betas?: unknown };
  assert.equal(req.fallbacks, 'default');
  assert.deepEqual(req.betas, ['server-side-fallback-2026-07-01']);
});
