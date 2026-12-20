import { readFileSync } from 'node:fs';
import { measureSource, scoreSource } from '../apps/api/src/catalog/quality-score.ts';
const rows = JSON.parse(readFileSync('.tmp/qp.json', 'utf8')) as any[];
const state = JSON.parse(readFileSync('logs/quality-loop.state.json', 'utf8'));
const kept = new Set(Object.entries(state.cases).filter(([, v]: any) => v.outcome === 'kept').map(([k]) => k.split('@')[0]));
let n = 0, cb = 0, ca = 0, sb = 0, sa = 0, stepsB = 0, stepsA = 0, cleanup = 0, waitsRemoved = 0, up = 0; const focus: Record<string, number> = {};
for (const r of rows) {
  if (!kept.has(r.key) || !r.before || !r.after) continue;
  const b = measureSource(r.before), a = measureSource(r.after); n++;
  cb += b.checkpoints; ca += a.checkpoints; stepsB += b.steps; stepsA += a.steps;
  const s1 = scoreSource(r.before, b).score, s2 = scoreSource(r.after, a).score; sb += s1; sa += s2; if (s2 > s1) up++;
  if (!b.hasCleanup && a.hasCleanup) cleanup++; waitsRemoved += Math.max(0, b.fixedSleeps - a.fixedSleeps); focus[r.focus] = (focus[r.focus] || 0) + 1;
}
console.log(JSON.stringify({ keptCases: kept.size, measured: n, checkpointsBefore: cb, checkpointsAfter: ca, stepsBefore: stepsB, stepsAfter: stepsA, avgScoreBefore: +(sb / n).toFixed(1), avgScoreAfter: +(sa / n).toFixed(1), scoreUp: up, cleanupAdded: cleanup, fixedWaitsRemoved: waitsRemoved, focus }));
