/**
 * Proves the "Stable test cases" and "Flaky test cases" dashboard tiles and the stabilisation feeder agree.
 *
 * Owner rule (2026-12-15): a case is stable when each of its last 10 results passed and flaky when it passed and
 * failed within those 10. The rule exists twice (apps/api/src/dashboard/stability.ts for the dashboard,
 * scripts/stabilize-suite.mjs for deciding what to re-run), so this file runs both on the same table of histories,
 * and checks that the console actually draws the two tiles from the dashboard's `stability` block.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyStability, summariseStability, STABILITY_WINDOW, CONFIRM_PASSES } from '../apps/api/src/dashboard/stability.ts';
import { classify, rank, pickBatch, pickSitFile, refusedPort, createRecord, freeCapacity, isAlone, inSoloWindow, AUTH_ABUSE } from '../scripts/stabilize-suite.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Newest-first 'P'/'F' history → the counts the SQL returns (results, passes, pass streak from the newest). */
const counts = (hist: string) => ({ n: hist.length, passed: [...hist].filter((c) => c === 'P').length, streak: hist.indexOf('F') === -1 ? hist.length : hist.indexOf('F') });

describe('stability rule', () => {
  const table: Array<[string, string]> = [
    ['', 'not_run'],
    ['F', 'failing'],
    ['FFFFFFFFFF', 'failing'],
    ['P', 'stabilising'],
    ['PPPPPPPPP', 'stabilising'],
    ['PPPPPPPPPP', 'stable'],
    ['PPPPPPPPPF', 'flaky'],
    ['FPPPPPPPPP', 'flaky'],
    ['PF', 'flaky'],
  ];

  it('names each history the same way in the dashboard and in the feeder', () => {
    for (const [hist, want] of table) {
      assert.equal(classifyStability(counts(hist)), want, `dashboard: ${hist || '(none)'}`);
      assert.equal(classify(hist), want, `feeder: ${hist || '(none)'}`);
    }
  });

  it('uses a window of ten results and five passes in a row to confirm', () => {
    assert.equal(STABILITY_WINDOW, 10);
    assert.equal(CONFIRM_PASSES, 5);
  });
});

describe('summariseStability', () => {
  const mk = (key: string, hist: string) => ({ id: `id-${key}`, key, name: `Case ${key}`, ...counts(hist) });

  it('counts stable, flaky, failing and stabilising cases, and how many young ones have five passes in a row', () => {
    const s = summariseStability([
      mk('a', 'PPPPPPPPPP'), mk('b', 'PPPPPPPPPP'),
      mk('c', 'PPFPPPPPPP'), mk('d', 'FFFFFPPPPP'), mk('e', 'FFFF'),
      mk('f', 'PPPPPP'), mk('g', 'PPP'),
    ], 4);
    assert.deepEqual({ stable: s.stable, flaky: s.flaky, failing: s.failing, stabilising: s.stabilising, confirmed: s.confirmed, not_run: s.not_run }, { stable: 2, flaky: 2, failing: 1, stabilising: 2, confirmed: 1, not_run: 4 });
    assert.equal(s.tracked, 11);
    assert.equal(s.window, 10);
  });

  it('lists the flakiest cases first', () => {
    const s = summariseStability([mk('a', 'PFPPPPPPPP'), mk('b', 'PFFFPPPPPP'), mk('c', 'PFFPPPPPPP')], 0);
    assert.deepEqual(s.flaky_cases.map((c) => [c.key, c.failed]), [['b', 3], ['c', 2], ['a', 1]]);
  });
});

describe('what the feeder re-runs, and when', () => {
  const base = { key: 'SB-API-X', editedSinceLast: false };

  it('runs never-run and just-fixed cases first, then passing streaks, then failures, then stable ones after a long rest', () => {
    assert.equal(rank({ ...base, hist: '', minutesSinceLast: null }), 0);
    assert.equal(rank({ ...base, hist: 'FFF', minutesSinceLast: 5, editedSinceLast: true }), 0);
    const building = rank({ ...base, hist: 'PPP', minutesSinceLast: 30 }) as number;
    assert.ok(building > 2 && building < 3);
    assert.equal(rank({ ...base, hist: 'FPP', minutesSinceLast: 30 }), 3);
    assert.equal(rank({ ...base, hist: 'PPPPPPPPPP', minutesSinceLast: 60 }), null);
    assert.equal(rank({ ...base, hist: 'PPPPPPPPPP', minutesSinceLast: 13 * 60 }), 4);
  });

  it('takes the case nearest to ten passes in a row first, whether or not it failed longer ago', () => {
    const at = (hist: string) => rank({ ...base, hist, minutesSinceLast: 30 }) as number;
    assert.ok(at('PPPPPPPPPF') < at('PPPPPP'), 'nine in a row beats six');
    assert.ok(at('PPPPPP') < at('PFP'), 'six in a row beats one');
    assert.equal(at('PPPFPPPPPP'), at('PPP'), 'only the passes since the last failure count');
  });

  it('does not let an edit put a passing case ahead: a catalogue reload marks every case as edited', () => {
    const c = { ...base, hist: 'PPPP', minutesSinceLast: 30 };
    assert.equal(rank({ ...c, editedSinceLast: true }), rank(c));
  });

  it('gives a case a rest between runs so a streak spans real time', () => {
    assert.equal(rank({ ...base, hist: 'PP', minutesSinceLast: 2 }), null);
    assert.notEqual(rank({ ...base, hist: 'PP', minutesSinceLast: 9 }), null);
    assert.equal(rank({ ...base, hist: 'FF', minutesSinceLast: 10 }), null, 'a failing case rests longer');
  });

  it('keeps cases that fail sign-ins on purpose out unless the engine is idle, and alone in their batch', () => {
    const abuse = { key: 'SIT-192_ADMIN_LOGIN_BACKOFF-A-BUILT-IN', editedSinceLast: false, hist: '', minutesSinceLast: null };
    assert.ok(AUTH_ABUSE.test(abuse.key));
    assert.equal(rank(abuse), null);
    assert.equal(rank(abuse, { quiet: true }), 0);
    const batch = pickBatch([abuse, { ...base, hist: '' }, { ...abuse, key: 'SIT-192_ADMIN_LOGIN_BACKOFF-B' }], { size: 10, allowSit: true });
    assert.deepEqual(batch.map((c: { key: string }) => c.key), ['SIT-192_ADMIN_LOGIN_BACKOFF-A-BUILT-IN', 'SIT-192_ADMIN_LOGIN_BACKOFF-B']);
  });

  it('rests a case that was sent but came back with no pass or fail, so it cannot hold the front of the queue', () => {
    // A skipped, blocked or dropped case adds nothing to the history: without this it was re-sent on every cycle.
    const skipped = { ...base, hist: '', minutesSinceLast: null, minutesSinceAttempt: 2 };
    assert.equal(rank(skipped), null);
    assert.equal(rank({ ...skipped, minutesSinceAttempt: 181 }), 0, 'tried again once it has rested');
    assert.equal(rank({ ...skipped, editedSinceLast: true }), 0, 'an edit is worth an immediate retry');
    const skippedSincePassing = { ...base, hist: 'PPP', minutesSinceLast: 900, minutesSinceAttempt: 2 };
    assert.equal(rank(skippedSincePassing), null, 'the rest is timed from the last time it was sent, not the last pass');
  });

  it('does not spend a worker on a case whose required service is not listening, until the case is edited', () => {
    assert.equal(refusedPort('fetch failed (ECONNREFUSED 192.168.65.254:18093)'), 18093);
    assert.equal(refusedPort('expected status 200 got 429'), null);
    const down = { ...base, hist: 'FF', minutesSinceLast: 120, lastMessage: 'fetch failed (ECONNREFUSED 192.168.65.254:8090)' };
    assert.equal(rank(down, { closedPorts: new Set([8090]) }), null);
    assert.equal(rank({ ...down, editedSinceLast: true }, { closedPorts: new Set([8090]) }), 0);
    assert.equal(rank(down, { closedPorts: new Set() }), 3, 'once the service listens again the case runs again');
  });

  it('sends one SIT file at a time, a few cases of it, because SIT cases run one after another', () => {
    const sit = (f: string, i: number) => ({ key: `SIT-${f}_SELENIUM-CASE-${i}`, editedSinceLast: false, hist: '', minutesSinceLast: null });
    const picked = pickBatch([...Array.from({ length: 12 }, (_, i) => sit('65', i)), sit('73', 0), { ...base, hist: '' }], { size: 30, allowSit: true });
    assert.equal(picked.filter((c: { key: string }) => c.key.startsWith('SIT-65')).length, 8);
    assert.equal(picked.some((c: { key: string }) => c.key.startsWith('SIT-73')), false);
    assert.equal(picked.some((c: { key: string }) => c.key === 'SB-API-X'), true);
    assert.equal(pickBatch([sit('65', 0)], { size: 5, allowSit: false }).length, 0);
  });
});

describe('cases whose newest result failed keep a share of the workers', () => {
  const c = (key: string, hist: string) => ({ key, hist });
  const passing = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((k) => c(k, 'PP'));
  const failed = ['f1', 'f2', 'f3'].map((k) => c(k, 'FP'));
  const pick = (list: Array<{ key: string; hist: string }>, opts: { size?: number; allowSit?: boolean; sent?: number } = {}) =>
    pickBatch(list, { size: 9, allowSit: true, ...opts }).map((x: { key: string }) => x.key);

  it('gives them one slot in four, keeping each group in its own order', () => {
    assert.deepEqual(pick([...passing, ...failed]), ['p1', 'p2', 'p3', 'f1', 'p4', 'p5', 'p6', 'f2', 'f3']);
  });

  it('carries the turn across batches, so small batches do not starve them', () => {
    // Three cases already sent: the next one is the fourth slot, which belongs to a failed case.
    assert.deepEqual(pick([...passing, ...failed], { size: 3, sent: 3 }), ['f1', 'p1', 'p2']);
  });

  it('gives the slot to the next failed case that can run when the first one cannot', () => {
    // A SIT case waits while SIT cases are already running; it must not use up the failed cases' turn.
    assert.deepEqual(pick([...passing, c('SIT-65_X', 'FP'), c('f1', 'FP')], { size: 4, allowSit: false }), ['p1', 'p2', 'p3', 'f1']);
  });
});

describe('SIT cases are fed a whole file at a time', () => {
  const c = (key: string, hist: string) => ({ key, hist });
  const ranked = [c('SIT-73_WORK-A', 'PPP'), c('SB-API-X', 'PP'), c('SIT-65_SCREENS-A', 'PP'), c('SIT-73_WORK-B', 'P'), c('SIT-65_SCREENS-B', 'FF'), c('SIT-90_OTHER-A', 'FF'), c('SIT-73_WORK-C', 'FP')];
  const keys = (turn: number, size?: number) => pickSitFile(ranked, { turn, size }).map((x: { key: string }) => x.key);

  it('takes every due case of the best-ranked file, failed ones included, and nothing that is not SIT', () => {
    assert.deepEqual(keys(0), ['SIT-73_WORK-A', 'SIT-73_WORK-B', 'SIT-73_WORK-C']);
    assert.deepEqual(keys(0, 2), ['SIT-73_WORK-A', 'SIT-73_WORK-B']);
  });

  it('gives every fourth turn to the file of the best-ranked failed case, so a file that only fails is not starved', () => {
    assert.deepEqual(keys(3), ['SIT-65_SCREENS-A', 'SIT-65_SCREENS-B']);
  });

  it('stops a run before it would outlast the 10 minutes after which the engine takes it for lost', () => {
    const slow = ['A', 'B', 'C', 'D'].map((n) => ({ ...c(`SIT-64_UI-${n}`, 'P'), ms: 100_000 }));
    assert.equal(pickSitFile(slow).length, 2);
    // One case longer than the whole budget still runs, on its own.
    assert.equal(pickSitFile([{ ...c('SIT-91_SOAK-A', 'P'), ms: 900_000 }, c('SIT-91_SOAK-B', 'P')]).length, 1);
  });

  it('sends nothing when no SIT case is due', () => {
    assert.deepEqual(pickSitFile([c('SB-API-X', 'P')]), []);
  });
});

describe('cases that run with nothing else on the engine', () => {
  const perf = { key: 'SB-PERF-API-HEALTH', hist: '', editedSinceLast: false, minutesSinceLast: null };

  it('holds back timing cases as well as sign-in abuse cases until the engine is idle', () => {
    assert.equal(isAlone('SB-PERF-API-HEALTH'), true);
    assert.equal(isAlone('SB-PT-LOGIN-EMPTY'), true);
    assert.equal(isAlone('SB-API-GET-ACTIONS'), false);
    assert.equal(rank(perf), null);
    assert.equal(rank(perf, { quiet: true }), 0);
  });

  it('sets aside the first minutes of every period for them', () => {
    const opts = { everyMinutes: 40, forMinutes: 10 };
    assert.equal(inSoloWindow(0, 0, opts), true);
    assert.equal(inSoloWindow(9 * 60_000, 0, opts), true);
    assert.equal(inSoloWindow(11 * 60_000, 0, opts), false);
    assert.equal(inSoloWindow(41 * 60_000, 0, opts), true);
    assert.equal(inSoloWindow(0, 0, { everyMinutes: 40, forMinutes: 0 }), false, 'can be switched off');
  });
});

describe('how much the feeder may send at once', () => {
  // Twenty browser workers on an 8-processor machine made sign-in steps time out at random, so the owner capped it at 10.
  it('never takes the engine above the cap, counting everyone\'s queued and running cases', () => {
    assert.equal(freeCapacity({ slots: 20, queued: 0, running: 0, maxBusy: 10 }), 10);
    assert.equal(freeCapacity({ slots: 18, queued: 0, running: 2, maxBusy: 10 }), 8);
    assert.equal(freeCapacity({ slots: 8, queued: 3, running: 12, maxBusy: 10 }), 0);
  });

  it('is limited by the workers free when no cap is set', () => {
    assert.equal(freeCapacity({ slots: 20, queued: 4, running: 0 }), 16);
    assert.equal(freeCapacity({ slots: 2, queued: 5, running: 18, maxBusy: 30 }), 0);
  });
});

describe('the feeder keeps its own record of results', () => {
  // The engine's run retention deletes all but a case's latest runs every hour, so ten in a row could never be counted
  // from the database alone.
  const row = (id: string, ok: string, at: number) => ({ id, key: 'SB-API-X', st: ok, at, msg: ok === 'P' ? '' : `failed ${id}` });

  it('still counts a result after the database has deleted it', () => {
    const record = createRecord();
    record.add(row('r1', 'P', 1));
    record.add(row('r2', 'P', 2));
    record.add(row('r3', 'P', 3)); // the next read of the database returns only r3
    assert.equal(record.hist('SB-API-X'), 'PPP');
  });

  it('counts a result once however often it is read, and keeps the newest ten, newest first', () => {
    const record = createRecord();
    assert.equal(record.add(row('r0', 'F', 0)), true);
    assert.equal(record.add(row('r0', 'F', 0)), false);
    for (let i = 1; i <= 10; i++) record.add(row(`r${i}`, 'P', i));
    assert.equal(record.hist('SB-API-X'), 'PPPPPPPPPP');
    assert.equal(record.latest('SB-API-X')?.at, 10);
    record.add(row('late', 'F', 5.5)); // arrives after newer ones: placed by time, not by arrival
    assert.equal(record.hist('SB-API-X'), 'PPPPPFPPPP');
    assert.equal(record.hist('NEVER-RUN'), '');
    assert.equal(record.latest('NEVER-RUN'), undefined);
  });
});

describe('the console shows both tiles', () => {
  const dash = readFileSync(path.join(here, '..', 'apps/api/public/catalog/dashboard.js'), 'utf8');
  const load = readFileSync(path.join(here, '..', 'apps/api/src/dashboard/load.ts'), 'utf8');

  it('draws "Stable test cases" and "Flaky test cases" from the dashboard stability block', () => {
    assert.match(dash, /kpi\('Stable test cases',st\.stable/);
    assert.match(dash, /kpi\('Flaky test cases',st\.flaky/);
    assert.match(dash, /d\.stability/);
  });

  it('puts the stability block in the dashboard payload', () => {
    assert.match(load, /stability: summariseStability\(/);
  });
});
