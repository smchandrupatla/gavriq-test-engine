/**
 * The `sfs` application's catalogue (S-H1 GSFSE-1740, S-H2 GSFSE-1761, S-H3 GSFSE-1791; EP-49 GSFSE-1732).
 *
 * Cases are generated from the SFS contract baseline and the screen registry (sfs-contract-baseline.json), so these
 * checks hold the generator to the rules: one contract case per operation, a persona matrix for every protected read,
 * the viewport matrix over all 54 pages, and no case that can change data on a standing stack.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SFS_ALL_CASES, SFS_ALL_SUITES, SFS_VIEWPORTS, sfsWidthPattern } from '../apps/api/src/catalog/sfs-app-cases.ts';
import { SANDBENCH_ALL_CASES } from '../apps/api/src/catalog/sandbench-catalog.ts';
import { ENGINE_CASES } from '../apps/api/src/catalog/engine-cases.ts';
import { SFS_CASES, SFS_SUITES } from '../apps/api/src/catalog/sfs-cases.ts';
import type { Baseline } from '../scripts/sfs-contract-baseline.mts';

const BASELINE: Baseline = JSON.parse(readFileSync(new URL('../apps/api/src/catalog/sfs-contract-baseline.json', import.meta.url), 'utf8'));
const opKey = (id: string) => `SFS-API-${id.toUpperCase()}`;
type Step = { action: string; method?: string; url?: string; value?: string; expected_status?: number | number[]; selector?: string; must_contain?: string };
const stepsOf = (c: { steps?: unknown[]; cleanupSteps?: unknown[] }) => [...(c.steps || []), ...(c.cleanupSteps || [])] as Step[];
const SAFETY = ['read-only', 'sandbox-only', 'sends-payments'];

describe('S-H1 the sfs application (GSFSE-1740)', () => {
  it('gives every case a unique SFS key the engine accepts and a suite that exists', () => {
    const suites = new Set(SFS_ALL_SUITES.map((s) => s.key));
    const seen = new Set<string>();
    for (const c of SFS_ALL_CASES) {
      assert.match(c.key, /^SFS-[A-Z0-9][A-Z0-9-]{2,115}$/, c.key);
      assert.ok(!seen.has(c.key), `duplicate ${c.key}`);
      seen.add(c.key);
      assert.ok(suites.has(c.suiteKey), `${c.key}: unknown suite ${c.suiteKey}`);
    }
    const others = new Set([...SANDBENCH_ALL_CASES, ...ENGINE_CASES].map((c) => c.key));
    assert.deepEqual(SFS_ALL_CASES.filter((c) => others.has(c.key)).map((c) => c.key), []);
  });

  it('seeds beside the platform cases of gavriq-sfs-enterprise without taking over any of their keys', () => {
    const theirs = new Set(SFS_CASES.map((c) => c.key));
    assert.deepEqual(SFS_ALL_CASES.filter((c) => theirs.has(c.key)).map((c) => c.key), []);
    const theirSuites = new Set(SFS_SUITES.map((x) => x.key));
    assert.deepEqual(SFS_ALL_SUITES.filter((x) => theirSuites.has(x.key)).map((x) => x.key), []);
  });

  it('names a Jira key and one safety class on every case', () => {
    for (const c of SFS_ALL_CASES) {
      assert.ok(c.tags.some((t) => /^jira:GSFSE-\d+$/.test(t)), `${c.key}: no jira:GSFSE tag`);
      assert.equal(c.tags.filter((t) => SAFETY.includes(t)).length, 1, `${c.key}: needs exactly one of ${SAFETY.join(', ')}`);
    }
  });
});

describe('S-H2 contract and persona cases (GSFSE-1761, S-D6 GSFSE-1863, S-D7 GSFSE-1878)', () => {
  it('has exactly one contract case per operation in the contract', () => {
    const keys = new Set(SFS_ALL_CASES.map((c) => c.key));
    assert.deepEqual(BASELINE.operations.map((o) => opKey(o.operationId)).filter((k) => !keys.has(k)), []);
    const contract = SFS_ALL_CASES.filter((c) => c.key.startsWith('SFS-API-'));
    assert.equal(contract.length, BASELINE.operations.length);
  });

  it('keeps standing stacks safe: a read-only case only reads, a write runs only against the sandbox', () => {
    for (const c of SFS_ALL_CASES) {
      for (const s of stepsOf(c).filter((x) => x.action === 'request')) {
        const method = (s.method || 'GET').toUpperCase();
        const signIn = /\/v1\/auth\/dev-login$/.test(s.url || '') || /\/api\/v1\/session\/login$/.test(s.url || '');
        if (c.tags.includes('read-only')) assert.ok(method === 'GET' || signIn, `${c.key}: ${method} ${s.url} in a read-only case`);
        if (c.tags.includes('sandbox-only')) assert.match(s.url || '', /^\{\{sandbox_api\}\}/, `${c.key}: a sandbox case must only call {{sandbox_api}}`);
        if (/\/v1\/insights\/summary/.test(s.url || '')) assert.ok(c.tags.includes('sandbox-only'), `${c.key}: reading the insights summary writes an audit event`);
      }
      if (c.tags.includes('sends-payments')) assert.equal(c.environment, 'sfs-sbe-preprod', `${c.key}: payments are sent only on the integration stack`);
      if (c.method === 'playwright') {
        for (const s of stepsOf(c).filter((x) => x.action === 'type')) assert.match(s.selector || '', /#sfs-(username|password)/, `${c.key}: a screen case types only into the sign-in form`);
        assert.ok(!stepsOf(c).some((s) => s.action === 'click' && !/sfs-login-form/.test(s.selector || '') && !/^(nav|\.nav|a\[href|\.tab|\[role="tab"\])/.test(s.selector || '')), `${c.key}: a screen case clicks only sign-in, menu links and tabs`);
      }
    }
  });

  it('checks every protected read for every persona: allowed reads answer, the others are refused', () => {
    for (const o of BASELINE.operations.filter((x) => x.method === 'GET' && x.action && x.operationId !== 'getInsightsSummary')) {
      for (const p of BASELINE.personas) {
        const c = SFS_ALL_CASES.find((x) => x.key === `SFS-AUTHZ-${o.operationId.toUpperCase()}-${p.username.toUpperCase()}`);
        assert.ok(c, `no persona case for ${o.operationId} as ${p.username}`);
        const last = (c!.steps as Step[]).at(-1)!;
        const allowed = o.allowedPersonas.includes(p.username);
        const want = allowed ? (o.path.includes('{') ? 404 : 200) : 403;
        assert.deepEqual([last.expected_status].flat(), [want], `${c!.key}`);
      }
      assert.ok(SFS_ALL_CASES.some((x) => x.key === `SFS-AUTHZ-${o.operationId.toUpperCase()}-NOAUTH`), `no anonymous case for ${o.operationId}`);
    }
  });
});

describe('S-H2 screens (S-D8 GSFSE-1891, S-D9 GSFSE-1898, S-D11 GSFSE-1919)', () => {
  it('opens every one of the 54 pages at every viewport of the matrix', () => {
    assert.equal(BASELINE.screens.length, 54);
    assert.equal(SFS_VIEWPORTS.length, 11);
    for (const s of BASELINE.screens) {
      for (const v of SFS_VIEWPORTS) {
        const key = `SFS-RESP-${v.width}X${v.height}-S${String(s.n).padStart(2, '0')}`;
        const c = SFS_ALL_CASES.find((x) => x.key === key);
        assert.ok(c, `missing ${key}`);
        assert.deepEqual((c!.validationRules as any).viewport, { width: v.width, height: v.height });
        const steps = c!.steps as Step[];
        assert.ok(steps.some((x) => x.action === 'navigate' && x.value?.endsWith(`/sfs/screens/${s.file}`)), `${key}: does not open ${s.file}`);
        assert.ok(steps.some((x) => x.action === 'assert_no_horizontal_overflow'), `${key}: no overflow check`);
        assert.ok(steps.some((x) => x.action === 'assert_computed_style_matches' && x.must_contain === sfsWidthPattern(v.width)), `${key}: no full-width check`);
        assert.ok(steps.some((x) => x.action === 'wait_for' && /h1/.test(x.selector || '')), `${key}: no heading check`);
      }
    }
  });

  it('accepts exactly the window width, less at most a scroll bar, as full width', () => {
    const re = new RegExp(sfsWidthPattern(1920));
    for (const ok of ['1920px', '1903px', '1919.5px']) assert.ok(re.test(ok), ok);
    for (const bad of ['1440px', '1902px', '1921px', '960px', '19200px']) assert.ok(!re.test(bad), bad);
  });

  it('has a journey case for every native page and an accessibility smoke case for every page', () => {
    for (const s of BASELINE.screens.filter((x) => x.native)) {
      assert.ok(SFS_ALL_CASES.some((c) => c.key.startsWith('SFS-GUI-') && (c.steps as Step[]).some((x) => x.value?.endsWith(`/sfs/screens/${s.file}`))), `no journey opens ${s.file}`);
    }
    for (const s of BASELINE.screens) assert.ok(SFS_ALL_CASES.some((c) => c.key === `SFS-A11Y-S${String(s.n).padStart(2, '0')}`), `no accessibility case for ${s.file}`);
  });
});

describe('S-H3 Sand Bench and SFS together (GSFSE-1791, S-D10 GSFSE-1904)', () => {
  it('sends a payment from Sand Bench on every channel and reads the SFS decision back', () => {
    const integ = SFS_ALL_CASES.filter((c) => c.key.startsWith('SFS-INT-'));
    for (const ch of ['API', 'KAFKA', 'MQ', 'FTP']) assert.ok(integ.some((c) => c.key.startsWith(`SFS-INT-${ch}-`)), `no ${ch} case`);
    for (const c of integ.filter((x) => x.tags.includes('sends-payments'))) {
      const urls = stepsOf(c).map((s) => s.url || '');
      assert.ok(urls.some((u) => u.startsWith('{{sbe_api}}/api/v1/test-cases/') && u.endsWith('/run')), `${c.key}: Sand Bench does not send`);
      assert.ok(urls.some((u) => u.startsWith('{{api}}/v1/intake/messages')), `${c.key}: SFS intake is not read back`);
      assert.ok((c.cleanupSteps || []).length >= 2, `${c.key}: no cleanup of the Sand Bench objects it created`);
    }
  });
});
