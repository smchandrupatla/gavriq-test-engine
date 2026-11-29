import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  parseCveOptions,
  npmAuditFindings,
  runCveMonitor,
} from '../scripts/cve-monitor.mjs';
import {
  parseWorkloadOptions,
  runWorkloadMonitor,
} from '../scripts/continuous-workload.mjs';

const workDirs: string[] = [];

afterEach(() => {
  while (workDirs.length) rmSync(workDirs.pop()!, { recursive: true, force: true });
});

function workDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'gte-monitor-'));
  workDirs.push(dir);
  return dir;
}

describe('continuous workload monitor', () => {
  it('bounds the default representative login, API and performance workload', () => {
    const opts = parseWorkloadOptions([], { ...process.env, WORKLOAD_MAX_RUNS: '2' });
    assert.equal(opts.maxRuns, 2);
    assert.ok(opts.cases.includes('SB-SMOKE-SESSION-ROUNDTRIP'));
    assert.ok(opts.cases.includes('SB-PERF-API-HEALTH'));
    assert.ok(opts.timeoutMs < 3_600_001);
  });

  it('queues one observable run and records a passed state', async () => {
    const dir = workDir();
    const requests: Array<{ method: string; route: string; body?: unknown }> = [];
    const opts = parseWorkloadOptions([], {
      ...process.env,
      WORKLOAD_MAX_RUNS: '1',
      WORKLOAD_INTERVAL_MS: '1000',
      WORKLOAD_STATE_FILE: path.join(dir, 'state.json'),
    });
    const request = async (_options: unknown, method: string, route: string, body?: unknown) => {
      requests.push({ method, route, body });
      if (method === 'POST') return { data: { run_id: 'run-test' } };
      return { data: { run_id: 'run-test', state: 'completed', verdict: 'pass', totals: { passed: 3, failed: 0 }, problems: [] } };
    };
    const outcome = await runWorkloadMonitor(opts, { request, sleep: async () => undefined, installSignals: false });
    assert.equal(outcome.stopped, false);
    assert.equal(outcome.failures, 0);
    const queued = requests.find((r) => r.method === 'POST');
    assert.deepEqual((queued?.body as any).scope.case_keys, opts.cases);
    assert.equal((queued?.body as any).exclusive, true);
    assert.ok(requests.some((r) => r.method === 'GET' && r.route === '/api/v1/runs/run-test'));
  });

  it('cancels the active run when its stop file appears', async () => {
    const dir = workDir();
    const stopFile = path.join(dir, 'stop');
    const opts = parseWorkloadOptions([], {
      ...process.env,
      WORKLOAD_MAX_RUNS: '1',
      WORKLOAD_INTERVAL_MS: '1000',
      WORKLOAD_RUN_TIMEOUT_MS: '10000',
      WORKLOAD_STOP_FILE: stopFile,
      WORKLOAD_STATE_FILE: path.join(dir, 'state.json'),
    });
    const routes: string[] = [];
    let polls = 0;
    const request = async (_options: unknown, method: string, route: string) => {
      routes.push(`${method} ${route}`);
      if (method === 'POST' && route === '/api/v1/runs') return { data: { run_id: 'run-stop' } };
      if (method === 'GET') {
        polls++;
        return { data: { run_id: 'run-stop', state: 'running', verdict: null } };
      }
      return { data: { cancelled: 1 } };
    };
    const outcome = await runWorkloadMonitor(opts, {
      request,
      installSignals: false,
      sleep: async () => { if (polls === 1) writeFileSync(stopFile, 'stop\n'); },
    });
    assert.equal(outcome.stopped, true);
    assert.ok(routes.includes('POST /api/v1/runs/run-stop/cancel'));
  });
});

describe('CVE monitor', () => {
  it('creates stable security findings for every npm advisory', () => {
    const findings = npmAuditFindings({
      vulnerabilities: {
        example: {
          severity: 'high',
          isDirect: true,
          range: '<2.0.0',
          fixAvailable: true,
          via: [{ title: 'Example advisory', url: 'https://example.invalid/GHSA-TEST' }],
        },
      },
    });
    assert.equal(findings.length, 1);
    assert.equal(findings[0]!.category, 'dependencies');
    assert.equal(findings[0]!.severity, 'high');
    assert.equal(findings[0]!.fingerprint, npmAuditFindings({
      vulnerabilities: {
        example: {
          severity: 'high',
          isDirect: true,
          range: '<2.0.0',
          fixAvailable: true,
          via: [{ title: 'Example advisory', url: 'https://example.invalid/GHSA-TEST' }],
        },
      },
    })[0]!.fingerprint);
  });

  it('publishes a failed report and visible blocking count without accepting advisories', async () => {
    const dir = workDir();
    const opts = parseCveOptions(['--no-publish'], {
      ...process.env,
      CVE_PROJECT: 'test-engine-review',
      CVE_PROJECT_ROOT: dir,
      CVE_STATE_FILE: path.join(dir, 'state.json'),
      CVE_STOP_FILE: path.join(dir, 'stop'),
    });
    opts.publish = true;
    let published: any;
    const outcome = await runCveMonitor(opts, {
      installSignals: false,
      audit: () => ({
        vulnerabilities: {
          vulnerable: {
            severity: 'high',
            isDirect: true,
            range: '<1.1.0',
            fixAvailable: true,
            via: [{ title: 'Known vulnerable dependency', url: 'https://example.invalid/advisory' }],
          },
        },
      }),
      publish: async (_options: unknown, report: unknown) => {
        published = report;
        return { key: 'SS-TEST' };
      },
      sleep: async () => undefined,
    });
    assert.equal(outcome.failures, 1);
    assert.equal(published.result, 'failed');
    assert.equal(published.findings[0].status, 'new');
    assert.equal(published.blocking.length, 1);
  });
});
