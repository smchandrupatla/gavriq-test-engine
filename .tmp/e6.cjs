const { edit } = require('./edit.cjs');
edit('apps/api/src/capacity.ts', [
[`  /** Weight in use now. */
  used: number;
}`,
`  /** Weight in use now. */
  used: number;
  /** Work is queued that does not fit in what is left of the budget, so the budget (not a lack of work) is what holds it back. */
  blocked?: boolean;
  /** Milliseconds since the budget last shrank because of timeouts; the timeouts counted are minutes old, so one bad spell must not be answered over and over. */
  sinceShrinkMs?: number;
}

/** After a shrink for timeouts the next one waits this long, while the evidence is replaced by results from the smaller budget. */
export const SHRINK_COOLDOWN_MS = 150_000;`],
["  if (believed && s.timeoutShare > cfg.shrinkTimeoutShare && cpu > cfg.busyCpu) return",
 "  if (believed && s.timeoutShare > cfg.shrinkTimeoutShare && cpu > cfg.busyCpu && (s.sinceShrinkMs ?? Infinity) >= SHRINK_COOLDOWN_MS) return"],
["  if (room && s.used >= budget * 0.8) return",
 "  if (room && (s.used >= budget * 0.8 || s.blocked === true)) return"],
["  history: [] as CapacityChange[],\n};", "  history: [] as CapacityChange[],\n  lastShrinkAt: 0,\n};"],
["  if (clamped !== state.budget) {\n    state.history.push(", "  if (clamped !== state.budget) {\n    if (clamped < state.budget && reason.includes('timed out')) state.lastShrinkAt = Date.now();\n    state.history.push("],
["async function readSignals(q: Query): Promise<Signals & { byClass: Record<WeightClass, number> }> {",
 "async function readSignals(q: Query, budget: number): Promise<Signals & { byClass: Record<WeightClass, number> }> {"],
["  const total5 = Number(res[0]?.total || 0);\n  return { loadPerCore, cpu, results: total5, timeoutShare: total5 ? Number(res[0]?.timed_out || 0) / total5 : 0, used: total, byClass };",
 "  const total5 = Number(res[0]?.total || 0);\n  const { rows: wait } = await q(`SELECT EXISTS (SELECT 1 FROM executions WHERE status = 'queued' AND COALESCE((metadata->>'weight')::int, 1) > $1) AS blocked`, [Math.max(0, budget - total)]);\n  return { loadPerCore, cpu, results: total5, timeoutShare: total5 ? Number(res[0]?.timed_out || 0) / total5 : 0, used: total, byClass, blocked: wait[0]?.blocked === true };"],
["  const s = await readSignals(q);\n  state.used = s.used; state.byClass = s.byClass; state.signals = { loadPerCore: s.loadPerCore, cpu: s.cpu, timeoutShare: s.timeoutShare, results: s.results, used: s.used };",
 "  const s = await readSignals(q, state.budget);\n  state.used = s.used; state.byClass = s.byClass;\n  state.signals = { loadPerCore: s.loadPerCore, cpu: s.cpu, timeoutShare: s.timeoutShare, results: s.results, used: s.used, blocked: s.blocked, sinceShrinkMs: state.lastShrinkAt ? Date.now() - state.lastShrinkAt : undefined };"],
]);
edit('tests/capacity.test.ts', [
[`  assert.equal(nextBudget(36, { ...calm, used: 10 }, cfg).budget, 36, "a budget nobody fills tells nothing about whether it is high enough");`,
`  assert.equal(nextBudget(36, { ...calm, used: 10 }, cfg).budget, 36, "a budget nobody fills tells nothing about whether it is high enough");
  assert.equal(nextBudget(12, { ...calm, used: 9, blocked: true }, cfg).budget, 14, "queued work that does not fit means the budget is what holds it back, even below 80% used");
  assert.equal(nextBudget(12, { ...calm, used: 9, blocked: false }, cfg).budget, 12, "nothing waiting that does not fit: hold");
  assert.equal(nextBudget(36, { ...calm, cpu: 0.95, timeoutShare: 0.4, sinceShrinkMs: 60_000 }, cfg).budget, 36, "one bad spell is not answered again while the old timeouts still count");
  assert.equal(nextBudget(36, { ...calm, cpu: 0.95, timeoutShare: 0.4, sinceShrinkMs: SHRINK_COOLDOWN_MS }, cfg).budget, 29, "after the pause it shrinks again if it is still bad");`],
["AGED_AFTER_MS, AGED_OVERSHOOT, MIN_RESULTS,", "AGED_AFTER_MS, AGED_OVERSHOOT, MIN_RESULTS, SHRINK_COOLDOWN_MS,"],
]);
console.log('ok');
