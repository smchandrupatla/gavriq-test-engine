/**
 * The application team's SIT suite in the engine: read as an inventory
 * (apps/api/src/sit-inventory.ts) and run from the source of the deployed
 * commit, one file once for all of its cases (apps/worker/src/runners/sit.ts).
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractTestNames, listEngineOwnedSitTests, listSitTests, sitKeyFor, sitLinkFor, sitMetaFor, sitObjectiveFor, sitScreenFields, sitScriptFor, uniqueSitKeyFor } from '../apps/api/src/sit-inventory.js';
import { namePattern, parseTapTests, runSit, runSitGroup, sitBaseFor, sitSourceRoot, sitTestOf } from '../apps/worker/src/runners/sit.js';

describe('SIT inventory', () => {
  it('finds tests declared with the usual name, an import alias, or a local wrapper', () => {
    assert.deepEqual(extractTestNames(`import { test } from "node:test";\ntest("first check", async () => {});\ntest('second "quoted" check', () => {});`), ['first check', 'second "quoted" check']);
    assert.deepEqual(extractTestNames('import { after, test as nodeTest } from "node:test";\nnodeTest("aliased", () => {});\n'), ['aliased']);
    // A local wrapper named test wins over the alias: that is why those files declare it.
    assert.deepEqual(
      extractTestNames('import { test as nodeTest } from "node:test";\nfunction test(name: string, fn: () => void) { nodeTest(name, fn); }\ntest("through the wrapper", () => {});\n'),
      ['through the wrapper']
    );
    assert.deepEqual(extractTestNames('import { test } from "node:test";\ntest(`GUI page ${page.path} is served`, () => {});\n'), ['GUI page ${page.path} is served']);
  });

  it('keeps every character of quoted and backslash-heavy source names', () => {
    const nav = 'NAV61 Business Use Cases -> Government & Public Sector highlights "All industries" only when it is the selected item';
    const regex = 'NAVX1 the old `.replace(/"/g, "")` remains a visible regression name';
    const parsed = extractTestNames([
      'import { test } from "node:test";',
      `test(${JSON.stringify(nav)}, () => {});`,
      `test(${JSON.stringify(regex)}, () => {});`,
    ].join('\n'));
    assert.deepEqual(parsed, [nav, regex]);
    assert.ok(parsed.every((name) => !/[\\]\s*$/.test(name)));
  });

  it('names a test the way the application side does, so both sides agree on it', () => {
    assert.equal(sitKeyFor('00-health', 'main application is healthy'), 'SIT-00_HEALTH-MAIN-APPLICATION-IS-HEALTHY');
    assert.equal(sitKeyFor('97c-aurora-rule-bench', 'TC5'), 'SIT-97C_AURORA_RULE_BENCH-TC5');
    assert.ok(sitKeyFor('76-selenium-navigation-health', 'x'.repeat(300)).length <= 120);
    assert.equal(sitLinkFor('00-health.sit.ts', 'db is up'), 'sit/cases/00-health.sit.ts::db is up (SIT runner, node:test)');
    assert.equal(sitScriptFor('00-health.sit.ts', null), 'sit/cases/00-health.sit.ts');
  });

  it('disambiguates repeated shortened keys deterministically without exceeding the key limit', () => {
    const fileKey = '126-load-100-user-concurrent-session-soak';
    const name = 'IMP-LOAD002: 100 distinct users signed in concurrently, held open for a sustained soak window';
    const identity = sitScriptFor(`${fileKey}.sit.ts`, name);
    const base = sitKeyFor(fileKey, name);
    const taken = new Set([base]);
    const first = uniqueSitKeyFor(fileKey, name, identity, taken);
    taken.add(first);
    const second = uniqueSitKeyFor(fileKey, name, identity, taken);
    assert.notEqual(first, second);
    assert.ok(second.length <= 120);
    assert.ok(!taken.has(second));
  });

  it('classifies a file it has no entry for from its name', () => {
    assert.deepEqual(sitMetaFor('00-health'), { suite: 'sit-health', type: 'smoke', method: 'http', tags: [] });
    assert.equal(sitMetaFor('76-selenium-navigation-health').method, 'selenium');
    assert.equal(sitMetaFor('86-pentest-authn').type, 'security');
    assert.deepEqual(sitMetaFor('101-business-use-case-card-payments-fraud-rule-engineering').tags, ['business-use-case']);
    assert.equal(sitMetaFor('78-data-responder-crud').suite, 'sit-78-data-responder-crud');
  });

  it('words the objective for a person: no reference codes, addresses, request verbs or status numbers', () => {
    const nav = sitObjectiveFor('NAV01 Overview opens with its title, highlights its sidebar entry and has no script errors', '76.sit.ts');
    assert.match(nav, /^Confirm that Overview opens with its title/);
    const api = sitObjectiveFor('TCG-GAP2 every gap and waiver route refuses anonymous calls: GET /api/v1/test-coverage/gaps answers 401', '111.sit.ts');
    assert.doesNotMatch(api, /\/api\/v1|GET |401|TCG-GAP2/);
    assert.match(api, /reading the test coverage gaps service answers a sign-in refusal/);
    assert.match(sitObjectiveFor('A user signs in and sees the console', 'x.sit.ts'), /^Confirm that a user signs in/);
    assert.match(sitObjectiveFor(null, '00-health.sit.ts'), /every check in the application team's SIT file 00-health\.sit\.ts/);
  });

  it('shows a named check as one measurable step with truthful setup, data, duration, and risk fields', () => {
    const smoke = sitScreenFields({
      file: '00-health.sit.ts',
      fileKey: '00-health',
      name: 'main application is healthy',
      meta: sitMetaFor('00-health'),
    });
    assert.equal(smoke.steps.length, 1);
    assert.match(smoke.steps[0]!.text, /main application is healthy/);
    assert.match(smoke.steps[0]!.expected, /failed, skipped, or missing results? is not a pass/i);
    assert.equal(smoke.expected_results, smoke.steps[0]!.expected);
    assert.equal(smoke.test_level, 'system');
    assert.match(smoke.preconditions, /Any required identity, companion service, or baseline fixture/);
    assert.match(smoke.test_data, /do not rely on records created by another test/);
    assert.doesNotMatch(smoke.test_data, /administrator identity|creates.*removes/i);
    assert.equal(smoke.priority, 'p1');
    assert.equal(smoke.severity, 'high');

    const security = sitScreenFields({
      file: '86-pentest-authn.sit.ts',
      fileKey: '86-pentest-authn',
      name: 'invalid session is refused',
      meta: sitMetaFor('86-pentest-authn'),
    });
    assert.equal(security.priority, 'p1');
    assert.equal(security.severity, 'high');

    const business = sitScreenFields({
      file: '101-business-use-case-card-payments-fraud-rule-engineering.sit.ts',
      fileKey: '101-business-use-case-card-payments-fraud-rule-engineering',
      name: 'case is accepted',
      meta: sitMetaFor('101-business-use-case-card-payments-fraud-rule-engineering'),
    });
    assert.equal(business.estimated_duration, '15-60m');

    const traceable = sitScreenFields({
      file: '51-use-case-api.sit.ts',
      fileKey: '51-use-case-api',
      name: 'UC-overview | See first-run status | backend catalogue contract',
      meta: sitMetaFor('51-use-case-api'),
    });
    assert.ok(traceable.attachments.some((attachment) => attachment.url === 'docs/use-cases/test-cases.json'));
  });

  it('lists every test of a suite on disk, and a file with no listable test as one whole-file entry', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'te-sit-inv-'));
    try {
      mkdirSync(path.join(dir, 'sit/cases'), { recursive: true });
      writeFileSync(path.join(dir, 'sit/cases/00-health.sit.ts'), 'import { test } from "node:test";\ntest("a", () => {});\ntest("b", () => {});\ntest("a", () => {});\n');
      writeFileSync(path.join(dir, 'sit/cases/99-computed.sit.ts'), 'import { test } from "node:test";\nfor (const n of names) test(n, () => {});\n');
      const { files, tests } = await listSitTests(dir);
      assert.deepEqual(files, ['00-health.sit.ts', '99-computed.sit.ts']);
      assert.deepEqual(tests.map((t) => `${t.file}::${t.name}`), ['00-health.sit.ts::a', '00-health.sit.ts::b', '99-computed.sit.ts::null']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps the seven engine-owned files when importing a deployed Sand Bench commit', async () => {
    const owned = await listEngineOwnedSitTests(process.cwd());
    assert.equal(owned.files.length, 7);
    assert.ok(owned.tests.length > 7);
    assert.ok(owned.files.includes('63-selenium-message-definition-wizard.sit.ts'));
    assert.ok(owned.files.includes('90-menu-stability.sit.ts'));
    const deployed = path.join(tmpdir(), 'missing-deployed-sit');
    assert.equal(sitBaseFor(deployed, 'sit/cases/90-menu-stability.sit.ts'), process.cwd());
    assert.equal(sitBaseFor(deployed, 'sit/cases/00-health.sit.ts'), deployed);
  });
});

describe('SIT results per test', () => {
  const tap = [
    'TAP version 13',
    '# Subtest: passes',
    'ok 1 - passes',
    '  ---',
    '  duration_ms: 12.5',
    "  type: 'test'",
    '  ...',
    '# Subtest: breaks \\# 2',
    'not ok 2 - breaks \\# 2',
    '  ---',
    '  duration_ms: 3',
    "  failureType: 'testCodeFailure'",
    "  error: 'expected 200, got 500'",
    "  code: 'ERR_ASSERTION'",
    '  ...',
    '# Subtest: not here',
    'ok 3 - not here # SKIP Selenium not reachable',
    '  ---',
    '  duration_ms: 0.2',
    '  ...',
    '1..3',
    '# tests 3',
  ].join('\n');

  it('reads each test of a stream: name, verdict, skip, duration, first error line', () => {
    const tests = parseTapTests(tap);
    assert.deepEqual(tests.map((t) => [t.name, t.ok, t.skipped, t.duration_ms, t.error]), [
      ['passes', true, false, 12.5, undefined],
      ['breaks # 2', false, false, 3, 'expected 200, got 500'],
      ['not here', true, true, 0.2, undefined],
    ]);
    assert.match(tests[1]!.block, /ERR_ASSERTION/);
    assert.doesNotMatch(tests[1]!.block, /not here/);
  });

  it('keeps what a skipped test waits for, and the ticket of a known defect', () => {
    const tests = parseTapTests([
      'ok 1 - needs a seed # SKIP the ISO user is not seeded on this stack: run npm run iso:seed-user',
      'not ok 2 - known gap \\# 7 # TODO the Generate button always answers an error',
      'ok 3 - plain',
    ].join('\n'));
    assert.deepEqual(tests.map((t) => [t.name, t.skipped, t.reason]), [
      ['needs a seed', true, 'the ISO user is not seeded on this stack: run npm run iso:seed-user'],
      ['known gap # 7', true, 'known defect: the Generate button always answers an error'],
      ['plain', false, undefined],
    ]);
  });

  it('keeps a multi-line error whole, so the actual and expected values are not lost', () => {
    const tap = [
      'not ok 1 - feeder starts on the next full hour',
      '  ---',
      '  duration_ms: 4',
      "  error: 'Expected values to be strictly equal:",
      '',
      "    '14:00' !== '15:00'",
      '',
      "    '",
      '  code: ERR_ASSERTION',
      '  ...',
      'not ok 2 - second',
      '  ---',
      '  error: |-',
      '    Expected values to be strictly equal:',
      '    1 !== 2',
      '  code: ERR_ASSERTION',
      '  ...',
    ].join('\n');
    const [first, second] = parseTapTests(tap);
    assert.equal(first!.error, "Expected values to be strictly equal: '14:00' !== '15:00'");
    assert.equal(second!.error, 'Expected values to be strictly equal: 1 !== 2');
  });

  it('matches a parameterised name against every generated instance', () => {
    const re = new RegExp(namePattern('GUI page ${page.path} is served'));
    assert.ok(re.test('GUI page /index.html is served'));
    assert.ok(!re.test('GUI page /index.html is served twice'));
  });

  it('reads the file and test out of a catalogue script', () => {
    assert.deepEqual(sitTestOf('sit/cases/00-health.sit.ts::main application is healthy'), { file: 'sit/cases/00-health.sit.ts', name: 'main application is healthy' });
    assert.deepEqual(sitTestOf('sit/cases/00-health.sit.ts'), { file: 'sit/cases/00-health.sit.ts', name: undefined });
    assert.equal(sitTestOf('health'), null);
    assert.equal(sitTestOf(''), null);
  });
});

describe('one SIT file, run once for all of its cases', () => {
  let source = '';
  const loads = () => readFileSync(path.join(source, 'loads.txt'), 'utf8').trim().split('\n').length;

  before(() => {
    source = mkdtempSync(path.join(tmpdir(), 'te-sit-src-'));
    mkdirSync(path.join(source, 'sit/cases'), { recursive: true });
    // Appends a line every time the file is loaded, i.e. once per process that runs it.
    writeFileSync(path.join(source, 'sit/cases/10-demo.sit.ts'), [
      'import { test } from "node:test";',
      'import assert from "node:assert/strict";',
      'import { appendFileSync } from "node:fs";',
      'appendFileSync(new URL("../../loads.txt", import.meta.url), "loaded\\n");',
      'test("alpha is fine", () => { assert.equal(process.env.SIT_API_BASE, "http://api.example"); });',
      'test("beta breaks", () => { assert.equal(1, 2, "one is not two"); });',
      'test("gamma is skipped", (t) => { t.skip("nothing to drive a browser with"); });',
      'test("delta is not asked for", () => { throw new Error("must not run"); });',
      'test("signs in as the administrator", () => { assert.equal(process.env.SIT_USERNAME, "admin"); assert.equal(process.env.SIT_PASSWORD, "admin-pw"); });',
    ].join('\n'));
  });
  after(() => rmSync(source, { recursive: true, force: true }));

  it('answers each case from one run of the file', async () => {
    const results = await runSitGroup({
      file: 'sit/cases/10-demo.sit.ts',
      sourceRoot: source,
      baseUrl: 'http://web.example',
      vars: { api: 'http://api.example', username: 'pool.op3', password: 'op-pw', admin_username: 'admin', admin_password: 'admin-pw' },
      timeoutSeconds: 60,
      tests: [
        { id: 'a', name: 'alpha is fine' },
        { id: 'b', name: 'beta breaks' },
        { id: 'c', name: 'gamma is skipped' },
        { id: 'e', name: 'signs in as the administrator' },
        { id: 'x', name: 'a test the file does not have' },
      ],
    });
    assert.equal(loads(), 1, 'the file ran in one process');
    assert.equal(results.get('a')!.status, 'passed', results.get('a')!.message);
    assert.equal(results.get('b')!.status, 'failed');
    assert.match(results.get('b')!.message, /one is not two/);
    assert.equal(results.get('b')!.classification, 'assertion_failure');
    assert.equal(results.get('c')!.status, 'skipped');
    assert.equal(results.get('c')!.message, 'gamma is skipped — skipped: nothing to drive a browser with', 'a skipped case says what it was waiting for');
    assert.deepEqual((results.get('c')!.metrics as any).skip_reasons, ['nothing to drive a browser with']);
    assert.equal(results.get('e')!.status, 'passed', 'the suite runs as the environment\'s administrator');
    assert.equal(results.get('x')!.status, 'failed');
    assert.equal(results.get('x')!.classification, 'script_problem');
    assert.match(results.get('x')!.message, /No test in sit\/cases\/10-demo\.sit\.ts is named/);
    // Each case keeps only its own part of the output as its evidence.
    assert.match(results.get('a')!.output || '', /alpha is fine/);
    assert.doesNotMatch(results.get('a')!.output || '', /beta breaks|delta/);
  });

  it('runs a single case through the same runner and keeps what the single-case path promised', async () => {
    writeFileSync(path.join(source, 'sit/cases/20-late-crash.sit.ts'), [
      'import { test } from "node:test";',
      'test("alpha is fine", () => {});',
      'setTimeout(() => { throw new Error("late boom"); }, 50);',
    ].join('\n'));
    const opts = { sourceRoot: source, baseUrl: 'http://web.example', vars: { api: 'http://api.example' }, timeoutSeconds: 60 };
    const ok = await runSit({ ...opts, script: 'sit/cases/10-demo.sit.ts::alpha is fine' });
    assert.equal(ok.status, 'passed', ok.message);
    assert.match(ok.output || '', /# pass 1/, 'a lone case keeps the whole TAP stream as its log');
    // The test passed, but the file died after it: a non-zero exit is never a pass.
    const crash = await runSit({ ...opts, script: 'sit/cases/20-late-crash.sit.ts::alpha is fine' });
    assert.equal(crash.status, 'failed', crash.message);
    assert.match(crash.message, /20-late-crash\.sit\.ts/);
    const cancelled = await runSit({ ...opts, script: 'sit/cases/10-demo.sit.ts::alpha is fine', signal: AbortSignal.abort() });
    assert.deepEqual([cancelled.status, cancelled.message], ['error', 'Run cancelled']);
    assert.equal((await runSit({ script: 'not-a-sit-file' })).classification, 'script_problem');
  });

  it('fails every case with the reason when the file is not in the deployed suite', async () => {
    const results = await runSitGroup({ file: 'sit/cases/404.sit.ts', sourceRoot: source, baseUrl: 'http://web.example', tests: [{ id: 'a', name: 'x' }, { id: 'b', name: 'y' }] });
    for (const id of ['a', 'b']) {
      assert.equal(results.get(id)!.status, 'failed');
      assert.match(results.get(id)!.message, /SIT file not found: sit\/cases\/404\.sit\.ts in the suite of the deployed commit/);
    }
  });

  it('finds the exported source of a deployed commit by its first twelve characters', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'te-sit-exports-'));
    const before = process.env.SIT_SOURCES_DIR;
    try {
      mkdirSync(path.join(base, 'a8d72039ae8e', 'sit', 'cases'), { recursive: true });
      process.env.SIT_SOURCES_DIR = base;
      assert.equal(sitSourceRoot('a8d72039ae8edc7374d41305cab21af44a2c1f25'), path.join(base, 'a8d72039ae8e'));
      assert.equal(sitSourceRoot('ffffffffffffffffffffffffffffffffffffffff'), undefined, 'a commit that was never exported');
      assert.equal(sitSourceRoot(undefined), undefined);
      assert.equal(sitSourceRoot('main'), undefined);
    } finally {
      if (before === undefined) delete process.env.SIT_SOURCES_DIR; else process.env.SIT_SOURCES_DIR = before;
      rmSync(base, { recursive: true, force: true });
    }
  });
});
