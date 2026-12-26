import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builderJob, fixerJob, jobCounts, workerJob } from '../apps/api/src/worker-jobs.ts';

test('a worker with a running execution is running that case', () => {
  const job = workerJob({ status: 'busy' }, [{ run_id: 'run-my18', current_case_name: 'New feeder needs a name' }]);
  assert.equal(job.kind, 'running');
  assert.equal(job.label, 'Running New feeder needs a name · run-my18');
});

test('running cases wins over a GPW lease the same worker holds', () => {
  const job = workerJob({ status: 'busy', reviewing: 2, assignment: { role: 'tester', objective: 'x' } }, [{ key: 'exec-1' }]);
  assert.equal(job.kind, 'running');
});

test('a busy worker with no execution in this selection is still running cases', () => {
  assert.equal(workerJob({ status: 'busy' }).kind, 'running');
});

test('GPW role work, then QA/QC review, then idle', () => {
  assert.deepEqual(workerJob({ status: 'online', assignment: { role: 'developer', objective: 'Fix KAN-12' } }),
    { kind: 'gpw_role', label: 'GPW developer: Fix KAN-12' });
  assert.deepEqual(workerJob({ status: 'online', reviewing: 1 }), { kind: 'qa_review', label: 'QA/QC review of 1 result' });
  assert.deepEqual(workerJob({ status: 'online' }), { kind: 'idle', label: 'Idle' });
});

test('an offline worker is offline whatever it last held', () => {
  assert.equal(workerJob({ status: 'offline', reviewing: 3 }, [{ key: 'exec-1' }]).kind, 'offline');
});

test('a fix agent is fixing a case, or reviewing one for a quality review', () => {
  assert.deepEqual(fixerJob({ case_key: 'SB-1' }), { kind: 'fixing', label: 'Fixing SB-1' });
  assert.deepEqual(fixerJob({ case_key: 'SB-2', source: 'quality_review' }), { kind: 'test_review', label: 'Reviewing SB-2' });
});

test('counts carry every kind, zeros included', () => {
  const c = jobCounts([workerJob({ status: 'online' }), workerJob({ status: 'online' }), fixerJob({ case_key: 'A' })]);
  assert.equal(c.idle, 2);
  assert.equal(c.fixing, 1);
  assert.equal(c.running, 0);
  assert.equal(Object.keys(c).length, 8);
});

test('a builder shows the code work it holds', () => {
  assert.deepEqual(builderJob({ key: 'WI-000001', kind: 'code_fix', title: 'SB-1: total' }), { kind: 'code_work', label: 'Code fix WI-000001 · SB-1: total' });
  assert.equal(builderJob({ key: 'WI-000002', kind: 'jira_task', title: 'x' }).label, 'Jira task WI-000002 · x');
});

test('long labels are cut to one line', () => {
  const job = workerJob({ status: 'busy' }, [{ current_case_name: 'x'.repeat(300) }]);
  assert.ok(job.label.length <= 90);
});

test('a worker that owns a case is fixing it, or proving it with its count of passes', () => {
  assert.deepEqual(workerJob({ status: 'online', owning: { case_key: 'SB-7', state: 'fixing' } }), { kind: 'fixing', label: 'Fixing SB-7' });
  assert.deepEqual(workerJob({ status: 'online', owning: { case_key: 'SB-7', state: 'proving', passes_in_row: 2 } }), { kind: 'fixing', label: 'Proving SB-7 (2 of 3 passes)' });
});

test('owning a case wins over running it', () => {
  assert.equal(workerJob({ status: 'busy', owning: { case_key: 'SB-7', state: 'proving', passes_in_row: 1 } }, [{ key: 'exec-1' }]).label, 'Proving SB-7 (1 of 3 passes)');
});
