/**
 * The run view: each case result shows its steps with what is done, the expected
 * result, the actual result, the step's status and the evidence captured at that
 * step (apps/api/src/run-steps.ts, GET /api/v1/execution-results/:id/steps), SIT
 * GUI files' screenshots reach the evidence store (apps/worker/src/runners/sit.ts),
 * and the console's run view has no execution-order section (it has its own page).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scratch = mkdtempSync(path.join(os.tmpdir(), 'gte-run-view-'));
process.env.EVIDENCE_DIR = scratch;

const { buildStepView, stepLogOf } = await import('../apps/api/src/run-steps.js');
const sit = await import('../apps/worker/src/runners/sit.js');
const { ensureEvidence } = await import('../apps/worker/src/evidence.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ev = (type: string, key: string, metadata: Record<string, unknown> = {}, content_type = type === 'screenshot' ? 'image/png' : 'application/json') => ({
  evidence_type: type,
  storage_key: key,
  content_type,
  size_bytes: 100,
  metadata,
  url: `/api/v1/evidence/file?key=${encodeURIComponent(key)}`,
});

const caseSteps = [
  { action: 'navigate', value: '{{web}}/index.html', text: 'Open the sign-in page.', expected: 'The page loads.' },
  { action: 'wait_for', selector: '#gate #username', text: 'Wait for the username field.', expected: 'It appears in time.' },
  { action: 'assert_text', expected: 'Sign in', text: 'Check the page says "Sign in".' },
];

describe('run view steps', () => {
  it('merges the recorded step log with the case steps and puts screenshots on their step', () => {
    const log = {
      steps: [
        { step: 1, action: 'navigate', text: 'Open the sign-in page.', expected: 'The page loads.', actual: 'The page opened: "Sand Bench" at http://x/index.html', outcome: 'passed', duration_ms: 500 },
        { step: 2, action: 'wait_for', outcome: 'failed', duration_ms: 10000, error: 'Waiting for element to be located By(css selector, #gate #username) timed out' },
      ],
    };
    const evidence = [
      ev('log', 'evidence/e1/selenium-steps-1-a.json'),
      ev('screenshot', 'evidence/e1/fail-1-b.png', { outcome: 'fail', step: 2 }),
    ];
    const view = buildStepView({ caseSteps, executionMethod: 'selenium', result: { status: 'failed', message: 'step 2 failed' }, log, evidence });
    assert.equal(view.source, 'recorded');
    assert.equal(view.steps.length, 3);
    assert.deepEqual(view.steps.map((s) => s.status), ['passed', 'failed', 'not_run']);
    assert.match(view.steps[0]!.actual, /The page opened/);
    assert.equal(view.steps[0]!.expected, 'The page loads.');
    assert.match(view.steps[1]!.actual, /timed out/);
    assert.match(view.steps[2]!.actual, /Not run/);
    assert.equal(view.steps[1]!.evidence.length, 1, 'the screenshot is shown against the failing step');
    assert.equal(view.steps[1]!.evidence[0]!.evidence_type, 'screenshot');
    assert.equal(view.evidence.length, 1, 'the step log itself is case-level evidence');
    assert.equal(view.step_log?.storage_key, 'evidence/e1/selenium-steps-1-a.json');
  });

  it('places an older final screenshot (no step number) on the failing or the last step', () => {
    const log = { steps: [{ step: 1, outcome: 'passed', duration_ms: 1 }, { step: 2, outcome: 'passed', duration_ms: 1 }, { step: 3, outcome: 'passed', duration_ms: 1 }] };
    const view = buildStepView({ caseSteps, result: { status: 'passed' }, log, evidence: [ev('screenshot', 'evidence/e/pass-1.png', { outcome: 'pass' })] });
    assert.equal(view.steps[2]!.evidence.length, 1);
    assert.equal(view.steps[2]!.actual, 'Done as expected.');
  });

  it('reads HTTP transcripts as steps with the server answer as the actual result', () => {
    const log = { exchanges: [{ step: 1, description: 'operator login', response: { status: 401, latency_ms: 26 }, outcome: 'failed', failure: 'expected status 200 got 401' }] };
    const evidence = [ev('http_transcript', 'evidence/e/http-1.json')];
    assert.equal(stepLogOf(evidence)?.storage_key, 'evidence/e/http-1.json');
    const view = buildStepView({ caseSteps: [{ action: 'request', method: 'POST', path: '/api/v1/session/login', expected_status: 200 }], result: { status: 'failed' }, log, evidence });
    assert.equal(view.steps[0]!.status, 'failed');
    assert.match(view.steps[0]!.actual, /answered 401 in 26 ms/);
    assert.match(view.steps[0]!.actual, /expected status 200 got 401/);
  });

  it('falls back to the plain-language remarks when no step log was stored', () => {
    const remarks = ['Step 1 — Open the sign-in page: done (625 ms).', 'Step 2 — Wait for the username field: FAILED — never appeared (10000 ms).', 'Result: failed — step 2.'];
    const view = buildStepView({ caseSteps, result: { status: 'failed', remarks }, evidence: [] });
    assert.equal(view.source, 'remarks');
    assert.deepEqual(view.steps.map((s) => s.status), ['passed', 'failed', 'not_run']);
    assert.equal(view.steps[1]!.duration_ms, 10000);
    assert.match(view.steps[1]!.actual, /never appeared/);
  });

  it('answers a one-step SIT case from the result, with its screenshot on the step', () => {
    const steps = [{ text: 'Run the named check "login works".', expected: 'The check passes.' }];
    const failed = buildStepView({ caseSteps: steps, result: { status: 'failed', message: 'console gate never hid' }, evidence: [ev('screenshot', 'evidence/e/sit-1-x-fail.png', { source: 'sit', outcome: 'fail' }), ev('log', 'evidence/e/sit-output-1.log', {}, 'text/plain')] });
    assert.equal(failed.source, 'definition');
    assert.equal(failed.steps[0]!.status, 'failed');
    assert.equal(failed.steps[0]!.actual, 'console gate never hid.');
    assert.equal(failed.steps[0]!.evidence.length, 1);
    assert.equal(failed.evidence.length, 1);
    const passed = buildStepView({ caseSteps: [...steps, ...steps], result: { status: 'passed', message: 'ok' }, evidence: [] });
    assert.deepEqual(passed.steps.map((s) => s.status), ['passed', 'passed']);
    const multiFail = buildStepView({ caseSteps: [...steps, ...steps], result: { status: 'failed', message: 'x' }, evidence: [] });
    assert.deepEqual(multiFail.steps.map((s) => s.status), ['not_recorded', 'not_recorded']);
  });
});

describe('SIT artefacts become evidence', () => {
  it('moves what a SIT run saved into the scratch dir as screenshot / log evidence', () => {
    const dir = sit.sitRunDir();
    assert.ok(dir && existsSync(dir));
    writeFileSync(path.join(dir!, 'buc02-login-FAIL.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(path.join(dir!, 'case.skipped.json'), '{"reason":"selenium down"}');
    writeFileSync(path.join(dir!, 'ignored.bin'), 'x');
    const found = sit.listSitArtefacts(dir);
    assert.deepEqual(found.map((a) => a.name).sort(), ['buc02-login-FAIL.png', 'case.skipped.json']);
    const shot = sit.adoptSitArtefact(found.find((a) => a.name.endsWith('.png'))!, 'login works')!;
    assert.equal(shot.type, 'screenshot');
    assert.equal(shot.content_type, 'image/png');
    assert.equal((shot.metadata as any).source, 'sit');
    assert.equal((shot.metadata as any).outcome, 'fail');
    assert.match(shot.storage_key, /^evidence\/sit-\d+-[0-9a-f]{6}-buc02-login-FAIL\.png$/);
    assert.ok(existsSync(path.join(scratch, path.basename(shot.storage_key))), 'moved into EVIDENCE_DIR where publishEvidence uploads from');
    assert.match(path.basename(shot.storage_key), /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/, 'a name the evidence store accepts');
  });

  it('gives a screenshot to the case whose test reported next', () => {
    const marks = [{ name: 'opens the list', at: 1000 }, { name: 'sub step', at: 2000 }, { name: 'edits a record', at: 2100 }];
    const caseOf = (n: string) => (n === 'opens the list' ? 'A' : n === 'edits a record' ? 'B' : null);
    assert.deepEqual(sit.ownerOfArtefact(900, marks, caseOf), { id: 'A', test: 'opens the list' });
    assert.deepEqual(sit.ownerOfArtefact(1500, marks, caseOf), { id: 'B', test: 'edits a record' });
    assert.equal(sit.ownerOfArtefact(5000, marks, caseOf), null);
    assert.equal(sit.tapHeadName('    not ok 3 - edits a record # TODO SB-12'), 'edits a record');
    assert.equal(sit.tapHeadName('# pass 3'), null);
  });

  it('keeps the TAP log next to the screenshots a SIT test saved', () => {
    const shot = { type: 'screenshot', storage_key: 'evidence/sit-1-abc123-x.png', content_type: 'image/png' };
    const items = ensureEvidence({ status: 'failed', message: 'x', duration_ms: 5, output: 'not ok 1 - x', metrics: { tests: 1 }, evidence: [shot] }, { method: 'sit', caseKey: 'SIT-X' });
    assert.deepEqual(items.map((i) => i.type), ['screenshot', 'log', 'metric']);
    const own = ensureEvidence({ status: 'passed', message: 'x', duration_ms: 5, evidence: [shot] }, { method: 'selenium' });
    assert.equal(own.length, 1, 'runners with their own files are unchanged');
  });
});

describe('console run view', () => {
  const app = readFileSync(path.join(root, 'apps/api/public/catalog/app.js'), 'utf8');
  const fn = (name: string) => {
    const start = app.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} exists`);
    const next = app.indexOf('\nfunction ', start + 10);
    return app.slice(start, next > 0 ? next : undefined);
  };

  it('shows steps with expected and actual results and evidence, not the execution order', () => {
    const run = fn('renderRun');
    assert.doesNotMatch(run, /Order of execution|planCard|run-plan/, 'no execution-order section on the run view');
    assert.match(run, /#\/run\/\$\{esc\(r\.id\)\}\/order/, 'links to the separate execution-order page');
    assert.doesNotMatch(run, /objective|preconditions|owner/i, 'no case definition details on the run view');
    const steps = fn('rvStepsHtml');
    for (const col of ['What is done', 'Expected result', 'Actual result', 'Status', 'Evidence']) assert.ok(steps.includes(col), col);
    assert.match(fn('rvLoadSteps'), /\/api\/v1\/execution-results\/.*\/steps/);
    assert.match(fn('rvEvidenceHtml'), /data-rv="zoom"/, 'screenshots enlarge on click');
    assert.match(fn('renderRunOrder'), /Order of execution/, 'the execution order has its own page');
  });

  it('links every run in a report to the run view', () => {
    assert.match(fn('reportPreviewHtml'), /Runs in this report[\s\S]*#\/run\//);
  });
});

describe('steps endpoint on a live engine', () => {
  const API = process.env.TEST_ENGINE_API || `http://127.0.0.1:${process.env.TEST_ENGINE_HOST_PORT || 8787}`;
  it('answers steps with expected and actual results for a recent result', async (t) => {
    let runs: any;
    try {
      const res = await fetch(`${API}/api/v1/test-runs?limit=5`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return t.skip('engine not reachable');
      runs = await res.json();
    } catch {
      return t.skip('engine not reachable');
    }
    const first = runs.data?.[0];
    if (!first) return t.skip('no results yet');
    const res = await fetch(`${API}/api/v1/execution-results/${first.id}/steps`);
    if (res.status === 404) return t.skip('engine predates the steps endpoint');
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.ok(Array.isArray(body.data.steps));
    for (const s of body.data.steps) {
      assert.ok(s.text && s.expected && s.actual, 'every step has what is done, expected and actual');
      assert.ok(['passed', 'failed', 'not_run', 'not_recorded'].includes(s.status));
    }
    const bad = await fetch(`${API}/api/v1/execution-results/not-a-uuid/steps`);
    assert.equal(bad.status, 404);
  });
});
