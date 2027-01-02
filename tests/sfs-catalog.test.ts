/**
 * GAVRIQ SFS Enterprise registered as an application under test: its catalogue,
 * its target manifest, its GPW profile, and the rule that specified-only cases
 * (features SFS has not built yet) are visible but never queued.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SFS_CASES, SFS_SUITES, SFS_TYPES } from '../apps/api/src/catalog/sfs-cases.ts';
import { SFS_API_CASES } from '../apps/api/src/catalog/sfs-api-cases.ts';
import { SFS_GUI_CASES } from '../apps/api/src/catalog/sfs-gui-cases.ts';
import { TYPE_TO_ENUM } from '../apps/api/src/catalog/types.ts';
import { readManifests } from '../apps/api/src/targets.ts';
import { RUNNABLE_SQL, leftOutMessage } from '../apps/api/src/suspension.ts';
import { STANDING_SAFETY, sfsEnvironments } from '../apps/api/src/catalog/sfs-environments.ts';
import { claimWriteRefusal, writesData } from '../apps/api/src/run-guards.ts';

const TEST_TYPES = ['unit', 'component', 'service', 'api', 'ui', 'integration', 'system', 'e2e', 'regression', 'smoke', 'sanity', 'acceptance', 'contract', 'database', 'workflow', 'event', 'batch', 'scheduler', 'file', 'performance', 'security', 'resilience', 'deployment', 'selenium-baseline', 'other'];
type Step = Record<string, any>;
const stepsOf = (c: (typeof SFS_CASES)[number]) => (c.steps || []) as Step[];
const executable = SFS_CASES.filter((c) => !c.specifiedOnly);
const specified = SFS_CASES.filter((c) => c.specifiedOnly);

/** The SFS routes the executable cases may use: each one was called on a running SFS (sfs-kit.ts). */
const VERIFIED_ROUTES: RegExp[] = [
  /^\{\{(?:sandbox_)?api\}\}\/(health|ready)$/,
  /^\{\{(?:sandbox_)?api\}\}\/v1\/te-no-such-route$/,
  /^\{\{(?:sandbox_)?api\}\}\/v1\/auth\/(me|dev-login|access-profile)$/,
  /^\{\{(?:sandbox_)?api\}\}\/v1\/intake\/(messages|channels)(\?.*)?$/,
  /^\{\{(?:sandbox_)?api\}\}\/v1\/lists\/versions(\/[^/?]+\/promote\?source=.+)?$/,
  /^\{\{(?:sandbox_)?api\}\}\/v1\/audit\/(events|verify)(\?.*)?$/,
  /^\{\{(?:sandbox_)?api\}\}\/v1\/cases\/[^/]+(\/audit\/verify)?$/,
  /^\{\{(?:sandbox_)?api\}\}\/v1\/tenants(\/[^/]+)?$/,
  /^\{\{(?:sandbox_)?api\}\}\/v1\/webhooks\/dlq$/,
  /^\{\{appAssist\}\}\/(health|auth\/sign-in|appassist\/overview|)$/,
  /^\{\{kafkaRest\}\}\/topics\/sfs\.payments\.inbound$/,
  // The event framework and its receiving desks (ST-EVT-21), each called on a running SFS and desk on 26 Dec 2026 (EVT).
  /^\{\{(?:sandbox_)?api\}\}\/v1\/events(\?.*)?$/,
  /^\{\{(?:sandbox_)?api\}\}\/v1\/event-subscriptions(\/[^/]+\/(status|replay))?$/,
  /^\{\{(?:sandbox_)?api\}\}\/v1\/event-dead-letters(\?.*)?$/,
  /^\{\{apiPortal\}\}\/app\/sfs\/(deliveries|evidence|reset)(\?.*)?$/,
  /^\{\{(kafkaPortal|mqPortal)\}\}\/app\/sfs\/(run|receive|send)$/,
  /^\{\{ftpPortal\}\}\/app\/sfs\/evidence$/,
  /^\{\{web\}\}\/sfs\/(index\.html|screens\/s01-sign-in\.html)$/,
];

describe('SFS catalogue', () => {
  it('has unique SFS- keys and names', () => {
    assert.ok(SFS_CASES.length >= 40, `only ${SFS_CASES.length} cases`);
    assert.equal(new Set(SFS_CASES.map((c) => c.key)).size, SFS_CASES.length, 'duplicate key');
    assert.equal(new Set(SFS_CASES.map((c) => c.name.toLowerCase())).size, SFS_CASES.length, 'duplicate name');
    for (const c of SFS_CASES) assert.match(c.key, /^SFS-[A-Z0-9-]+$/, c.key);
  });

  it('puts every case in a known suite whose type is registered', () => {
    const types = new Set(SFS_TYPES.map((t) => t.key));
    for (const s of SFS_SUITES) {
      assert.ok(types.has(s.typeKey), `${s.key}: type ${s.typeKey} not in SFS_TYPES`);
      assert.ok(TYPE_TO_ENUM[s.typeKey], `${s.key}: type ${s.typeKey} has no test_type`);
    }
    for (const c of SFS_CASES) {
      assert.ok(SFS_SUITES.some((s) => s.key === c.suiteKey), `${c.key}: unknown suite ${c.suiteKey}`);
      assert.ok(TEST_TYPES.includes(c.testType), `${c.key}: test type ${c.testType} is not a test_type value`);
    }
    for (const s of SFS_SUITES) assert.ok(SFS_CASES.some((c) => c.suiteKey === s.key), `${s.key} is empty`);
  });

  it('ties every case to an SFS story and requirement (no invented ids)', () => {
    const backlogIds = new Set<string>();
    for (const c of SFS_CASES) {
      const stories = c.tags.filter((t) => t.startsWith('story:')).map((t) => t.slice(6));
      const reqs = c.tags.filter((t) => t.startsWith('req:')).map((t) => t.slice(4));
      const actions = c.tags.filter((t) => t.startsWith('action:'));
      assert.ok(stories.length || actions.length, `${c.key}: no story or catalogue action`);
      for (const s of stories) { assert.match(s, /^ST-[A-Z]{3}-\d{2}$/, `${c.key}: story ${s}`); backlogIds.add(s); }
      for (const r of reqs) assert.match(r, /^[A-Z]{3}-\d{2}$/, `${c.key}: requirement ${r}`);
      assert.ok(c.tags.includes('sfs'), `${c.key}: no sfs tag`);
    }
    assert.ok([...backlogIds].some((s) => s.startsWith('ST-EVT-')), 'no event framework story covered');
  });

  it('covers the asked areas: health, sign-in, intake on every channel, events, audit, tenancy, access', () => {
    const has = (pred: (c: (typeof SFS_CASES)[number]) => boolean, what: string) => assert.ok(SFS_CASES.some(pred), `no case for ${what}`);
    has((c) => c.key.includes('HEALTH'), 'health');
    has((c) => c.key.includes('READY'), 'readiness');
    has((c) => c.suiteKey === 'sfs-sign-in', 'sign-in closed behaviour');
    has((c) => c.suiteKey === 'sfs-intake-api' && !c.specifiedOnly, 'intake over the API');
    for (const ch of ['kafka', 'mq', 'ftp']) has((c) => c.tags.includes(ch) && c.key.startsWith('SFS-INTAKE-'), `intake over ${ch}`);
    for (const story of ['ST-EVT-03', 'ST-EVT-07', 'ST-EVT-08', 'ST-EVT-14', 'ST-EVT-15', 'ST-EVT-16', 'ST-EVT-17', 'ST-EVT-18']) has((c) => c.tags.includes(`story:${story}`), story);
    has((c) => c.suiteKey === 'sfs-audit', 'audit integrity');
    has((c) => c.suiteKey === 'sfs-tenancy', 'tenancy isolation');
    has((c) => c.suiteKey === 'sfs-access', 'access refusals');
  });

  it('marks unbuilt features as specified, never as executable', () => {
    assert.ok(specified.length >= 1 && executable.length >= 50, `${executable.length} executable, ${specified.length} specified`);
    for (const c of specified) {
      assert.ok(c.specifiedOnly!.awaits.length && c.specifiedOnly!.awaits.every((s) => /^ST-[A-Z]{3}-\d{2}$/.test(s)), `${c.key}: awaits no story`);
      assert.ok(c.specifiedOnly!.detail.length > 20, `${c.key}: no detail`);
      assert.ok(c.tags.includes('specified-not-executable'), `${c.key}: not tagged specified`);
    }
    for (const c of executable) assert.ok(!c.tags.includes('specified-not-executable'), `${c.key}: tagged specified but executable`);
    // The event framework (EP-50 EVT) is built: its cases are executable except where they say what they await
    // (tests/sfs-eventing-evt.test.ts).
  });

  it('lets executable cases call only routes verified on a running SFS', () => {
    const problems: string[] = [];
    for (const c of executable) {
      for (const [i, s] of stepsOf(c).entries()) {
        const url = String(s.url || s.value || '');
        if (s.action !== 'request' && s.action !== 'navigate') continue;
        if (!VERIFIED_ROUTES.some((re) => re.test(url))) problems.push(`${c.key} step ${i + 1}: ${url}`);
      }
    }
    assert.deepEqual(problems, []);
  });

  it('never puts a secret in a case: the demo password and the intake key come from variables', () => {
    for (const c of SFS_CASES) {
      const text = JSON.stringify(c);
      assert.doesNotMatch(text, /"password":"(?!\{\{sfs_password\}\}|te-not-the-demo-password)/, `${c.key}: literal password`);
      assert.doesNotMatch(text, /Bearer (?!\{\{|dev-sess-|te-wrong-intake-key-)/, `${c.key}: literal bearer token`);
      for (const s of stepsOf(c)) {
        const u = s.body?.username;
        if (typeof u === 'string') assert.match(u, /^\{\{sfs_(maker|checker|analyst|auditor)\}\}$/, `${c.key}: hard-coded persona ${u}`);
      }
    }
  });

  it('signs in to the Kafka and MQ desks on every desk call: HTTP Basic with the desks\' default account', () => {
    // The desks require a login (docs/desk-login.md in each desk); admin / password is their published default,
    // the owner's choice for local test tools, so it is not a secret of the run.
    const expected = `Basic ${Buffer.from('admin:password').toString('base64')}`;
    const calls: string[] = [];
    const problems: string[] = [];
    for (const c of SFS_CASES) {
      stepsOf(c).forEach((s, i) => {
        const url = String(s.url || '');
        if (!/^\{\{(kafkaPortal|mqPortal)\}\}/.test(url)) return;
        calls.push(`${c.key} step ${i + 1}`);
        if (s.headers?.authorization !== expected) problems.push(`${c.key} step ${i + 1}: ${url}`);
      });
    }
    assert.ok(calls.length >= 3, `only ${calls.length} desk calls found`);
    assert.deepEqual(problems, []);
  });

  it('starts every signed-in case with its own sign-in, so cases run alone and in parallel', () => {
    for (const c of executable.filter((x) => x.method === 'http')) {
      const saved = new Set<string>();
      for (const [i, s] of stepsOf(c).entries()) {
        for (const m of JSON.stringify(s.headers || {}).matchAll(/\{\{(\w+_token)\}\}/g)) assert.ok(saved.has(m[1]!), `${c.key} step ${i + 1}: uses ${m[1]} before signing in`);
        for (const name of Object.keys(s.save || {})) saved.add(name);
      }
    }
  });
});

describe('SFS registration', () => {
  it('has a valid target manifest with development environments only', () => {
    const m = readManifests('targets').find((x) => x.key === 'gavriq-sfs-enterprise');
    assert.ok(m, 'targets/gavriq-sfs-enterprise/target.json missing');
    assert.deepEqual(m!.environments.map((e) => e.name), ['local', 'integration']);
    for (const e of m!.environments) assert.notEqual(e.type, 'production');
    assert.ok(m!.services?.api && m!.services?.health?.endsWith('/health'));
  });

  it('seeds the application, both environments and the secret references', () => {
    const seed = readFileSync('apps/api/src/seed-realistic-catalog.ts', 'utf8');
    assert.match(seed, /'gavriq-sfs-enterprise': \{ appKey: 'gavriq-sfs-enterprise', defaultEnvironment: 'gavriq-sfs-enterprise-local'/);
    assert.match(seed, /const APPLICATIONS = \['sand-bench', 'gavriq-test-engine', 'gavriq-sfs-enterprise'\]/);
    assert.match(seed, /upsertEnvironment\('gavriq-sfs-enterprise-local'/);
    assert.match(seed, /upsertEnvironment\('gavriq-sfs-enterprise-integration'/);
    assert.match(seed, /sfs_password: 'SFS_DEV_PASSWORD', sfs_intake_key: 'SFS_INTAKE_API_KEY'/);
    assert.match(seed, /sfs_password: '', sfs_intake_key: ''/);
    // Every address is on loopback.
    for (const m of seed.matchAll(/localUrl\('SFS_\w+', '([^']+)'\)/g)) assert.match(m[1]!, /^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('has a GPW profile whose pinned documents cover every governing kind', () => {
    const profiles = JSON.parse(readFileSync('config/gpw.json', 'utf8'));
    const pins = JSON.parse(readFileSync('config/gpw-authorities.json', 'utf8'));
    const p = profiles['gavriq-sfs-enterprise'];
    assert.ok(p, 'no GPW profile');
    for (const kind of Object.keys(p.documents).filter((k) => !['business', 'features'].includes(k))) assert.match(pins['gavriq-sfs-enterprise'][kind] || '', /^[a-f0-9]{64}$/, `no pin for ${kind}`);
  });
});

describe('specified-only cases are never queued', () => {
  it('the shared runnable predicate leaves out cases still to be automated', () => {
    assert.match(RUNNABLE_SQL, /automation_status <> 'to_be_automated'/);
    assert.match(RUNNABLE_SQL, /suspended_at IS NULL/);
  });

  it('says how many specified cases were left out', () => {
    assert.equal(
      leftOutMessage([{ id: '1', key: 'A', reason: 'specified', detail: '' }, { id: '2', key: 'B', reason: 'suspended', detail: '' }]),
      '2 cases were left out (1 suspended, 1 specified only, not built yet).'
    );
  });

  it('the seed writes specified cases as drafts still to be automated', () => {
    const seed = readFileSync('apps/api/src/seed-realistic-catalog.ts', 'utf8');
    assert.match(seed, /c\.specifiedOnly \? 'to_be_automated' : 'automated'/);
    assert.match(seed, /c\.specifiedOnly \? 'draft' : 'active'/);
    assert.match(seed, /\$32::automation_status,\$33::test_lifecycle/);
  });
});

describe('GSFSE-2133 the standing SFS environments refuse writes', () => {
  const STANDING = ['gavriq-sfs-enterprise-local', 'gavriq-sfs-enterprise-integration'];
  const stored = (c: (typeof SFS_CASES)[number]) => ({ key: c.key, steps: c.steps, validation_rules: { cleanup_steps: c.cleanupSteps } });
  // The policy each source writes for an environment: the seed's own call (its default allows writes), and the target
  // manifest that registers the environment at every boot when the seed has not run (targets.ts registerTarget).
  const seed = readFileSync('apps/api/src/seed-realistic-catalog.ts', 'utf8');
  const manifest = readManifests('targets').find((x) => x.key === 'gavriq-sfs-enterprise')!;
  const POLICY_FROM: Record<string, (k: string) => object> = {
    seed: (k) => (seed.match(new RegExp(`upsertEnvironment\\('${k}',[^\\n]*\\);`))?.[0].endsWith(', STANDING_SAFETY);') ? STANDING_SAFETY : { write_api: 'allowed' }),
    manifest: (k) => manifest.environments.find((e) => `${manifest.key}-${e.name}` === k)?.safety_policy ?? {},
  };
  // What claimWriteRefusal reads from Postgres, answered in memory: the environment row as that source wrote it, then the claimed cases.
  const fakeDb = (envKey: string, policy: object, cases: Array<(typeof SFS_CASES)[number]>) => ({
    query: async (text: string) => ({ rows: /FROM environments/.test(text) ? [{ key: envKey, safety_policy: policy }] : cases.map(stored) }),
  });

  it('seeds both with the write-prohibited policy of the other standing stacks', () => {
    assert.equal(STANDING_SAFETY.write_api, 'prohibited');
    assert.equal(sfsEnvironments().find((e) => e.key === 'sfs-local')!.safety, STANDING_SAFETY);
    for (const k of STANDING) assert.match(seed, new RegExp(`upsertEnvironment\\('${k}',[^\\n]*, sfsConfig, STANDING_SAFETY\\);`), k);
  });

  it('refuses a writing case at claim on both, as the seed or the manifest wrote them, and lets a read-only case through', async () => {
    const writer = SFS_CASES.find((c) => c.key === 'SFS-EVT-KAFKA-DELIVERY')!;
    const reader = executable.find((c) => !writesData(stored(c)))!;
    for (const [source, policyOf] of Object.entries(POLICY_FROM)) for (const k of STANDING) {
      assert.match((await claimWriteRefusal(fakeDb(k, policyOf(k), [writer, reader]), 'env-id', ['a', 'b'])) || '', new RegExp(`${k} prohibits writes.*SFS-EVT-KAFKA-DELIVERY`), `${source}: ${k}`);
      assert.equal(await claimWriteRefusal(fakeDb(k, policyOf(k), [reader]), 'env-id', ['b']), null, `${source}: ${k}`);
    }
  });

  it('runs every platform case that writes on the throwaway SFS API, calling only it', () => {
    const sandbox = sfsEnvironments().find((e) => e.key === 'sfs-sandbox')!;
    const moved = SFS_CASES.filter((c) => c.sourceFile === 'sfs-platform-cases.ts' && writesData(stored(c)));
    assert.equal(moved.length, 16);
    for (const c of moved) {
      assert.equal(c.environment, 'sfs-sandbox', c.key);
      assert.ok(!JSON.stringify(c).includes('{{api}}'), `${c.key} still calls the standing stack`);
      for (const v of new Set([...JSON.stringify(c).matchAll(/\{\{(sandbox_api|sfs_(?:maker|checker|analyst|auditor|password|intake_key))\}\}/g)].map((m) => m[1]!))) assert.ok(v in sandbox.vars, `${c.key}: sfs-sandbox has no ${v}`);
    }
    assert.equal(sandbox.secretEnv.sfs_intake_key, 'SFS_INTAKE_API_KEY');
  });

  it('leaves the channel and event cases refused: no throwaway environment has the brokers and desks', () => {
    const left = SFS_CASES.filter((c) => !c.specifiedOnly && writesData(stored(c)) && STANDING.includes(c.environment || 'gavriq-sfs-enterprise-local'));
    assert.deepEqual(left.map((c) => c.key), [
      'SFS-INTAKE-KAFKA-PAYMENT-SCREENED', 'SFS-INTAKE-MQ-PAYMENT-SCREENED', 'SFS-EVT-ACTION-EMITS-ONE-EVENT', 'SFS-EVT-DENIED-ACTION-EMITS-NOTHING',
      'SFS-EVT-SEQUENCE-GAP-FREE', 'SFS-EVT-KAFKA-DELIVERY', 'SFS-EVT-MQ-DELIVERY', 'SFS-EVT-CSV-SFTP-BATCH', 'SFS-EVT-WEBHOOK-SIGNED-DELIVERY',
      'SFS-EVT-REPLAY-ONE-SUBSCRIPTION',
    ]);
  });
});

describe('SFS cases that need a sign-in provider, and the SCIM read a person may not do', () => {
  const needs = (c: any) => Array.isArray(c.validationRules?.requires_vars) && c.validationRules.requires_vars.includes('sign_in_provider');
  it('only the identity routes need a sign-in provider; sfs-local has one (SFS #87), sfs-sbe-preprod does not, so the worker skips them there', () => {
    const keys = SFS_API_CASES.filter(needs).map((c) => c.key).sort();
    assert.equal(keys.length, 16);
    for (const k of keys) assert.match(k, /^SFS-(API-(AUTHORIZE|LISTSESSIONS|READAUTHORIZATIONSERVER(KEYS|METADATA)|READAUTHSESSION|READOPENIDCONFIGURATION|SIGNIN(START|CALLBACK))|AUTHZ-LISTSESSIONS-[A-Z]+)$/, k);
    const env = (key: string) => sfsEnvironments().find((x) => x.key === key)!;
    assert.equal(env('sfs-local').vars.sign_in_provider, 'sfs-dev-signin');
    assert.ok(!env('sfs-sbe-preprod').vars.sign_in_provider, 'sfs-sbe-preprod sets sign_in_provider');
  });
  it('the identity routes that do not answer 200 expect what the contract documents, and never follow a redirect to the sign-in provider', () => {
    const want: Record<string, [string, number]> = {
      'SFS-API-SIGNINSTART': ['/v1/auth/sign-in?tenant=northbridge-uk', 302],
      'SFS-API-SIGNINCALLBACK': ['/v1/auth/callback', 303],
      'SFS-API-AUTHORIZE': ['/oauth2/authorize', 400],
      'SFS-API-READAUTHSESSION': ['/v1/auth/session', 401],
    };
    for (const [key, [path, status]] of Object.entries(want)) {
      const step: any = (SFS_API_CASES.find((c) => c.key === key) as any)?.steps.at(-1);
      assert.ok(step, `${key} exists`);
      assert.equal(step.url, `{{api}}${path}`, key);
      assert.equal(step.expected_status, status, key);
      assert.equal(step.follow_redirects, false, key);
    }
  });
  it('sfs-local names every dev persona a case signs in as, and a case that needs the throwaway API says so (so it is skipped, not failed)', () => {
    const local = sfsEnvironments().find((x) => x.key === 'sfs-local')!.vars;
    const all = [...SFS_CASES, ...SFS_API_CASES, ...SFS_GUI_CASES] as any[];
    const used = new Set(all.flatMap((c) => JSON.stringify(c.steps).match(/\{\{sfs_(maker|checker|analyst|auditor)\}\}/g) || []));
    assert.ok(used.size > 0, 'some case signs in as a dev persona');
    for (const v of used) assert.ok(local[v.slice(2, -2)], `sfs-local sets ${v}`);
    const sandbox = all.filter((c) => JSON.stringify(c.steps).includes('{{sandbox_api}}'));
    assert.ok(sandbox.length > 0, 'some case uses the throwaway API');
    for (const c of sandbox) assert.ok(c.environment === 'sfs-sandbox' || c.validationRules?.requires_vars?.includes('sandbox_api'), `${c.key} needs sandbox_api`);
    assert.ok(SFS_API_CASES.filter((c: any) => JSON.stringify(c.steps).includes('{{sandbox_api}}')).every((c: any) => c.validationRules?.requires_vars?.includes('sandbox_api')));
  });
  it('the browser sign-in waits for the workspace menu to be on the page, not visible (narrow screens fold it away)', () => {
    const waits = (SFS_GUI_CASES as any[]).flatMap((c) => c.steps).filter((s: any) => s.action === 'wait_for' && s.selector === 'nav.sidebar');
    assert.ok(waits.length > 0, 'some case waits for the workspace');
    for (const s of waits) assert.equal(s.state, 'attached');
  });
  it('App Assist: sfs-local runs the dev sign-in, so only the dev sign-in case runs there; the closed and identity-provider cases say what they need', () => {
    const local = sfsEnvironments().find((x) => x.key === 'sfs-local')!.vars;
    const c = (key: string): any => SFS_CASES.find((x) => x.key === key);
    const needs = (key: string) => c(key)?.validationRules?.requires_vars ?? [];
    assert.deepEqual(needs('SFS-SMOKE-APPASSIST-HEALTH-CLOSED'), ['app_assist_closed']);
    assert.deepEqual(needs('SFS-AUTH-APPASSIST-SIGN-IN-GOES-TO-IDP'), ['app_assist_oidc_issuer']);
    assert.deepEqual(needs('SFS-AUTH-APPASSIST-DEV-SIGN-IN-RETURNS-TO-CALLBACK'), ['app_assist_dev_sign_in']);
    assert.equal(local.app_assist_dev_sign_in, 'on');
    assert.ok(!local.app_assist_closed && !local.app_assist_oidc_issuer);
    const dev = c('SFS-AUTH-APPASSIST-DEV-SIGN-IN-RETURNS-TO-CALLBACK').steps[0];
    assert.deepEqual(dev.expect_headers.filter((h: any) => h.name === 'location').map((h: any) => h.contains), ['/auth/callback?', 'code=', 'state=']);
    assert.equal(c('SFS-AUTH-APPASSIST-PAGES-CLOSED').steps[1].expect_headers[0].contains, '/s55-appassist-sign-in.html');
  });
  it('the journeys to the two tabbed pages wait for their first tab, not a list, and press nothing there', () => {
    const want: Record<string, string> = { 's42-retention-legal-hold.html': 'Retention purge', 's50-audit-verifier.html': 'Verify the chain now' };
    for (const [file, text] of Object.entries(want)) {
      const c: any = (SFS_GUI_CASES as any[]).find((x) => x.suiteKey === 'sfs-gui-journeys' && x.steps.some((s: any) => s.action === 'navigate' && String(s.value).endsWith(file)));
      assert.ok(c, `a journey opens ${file}`);
      const after = c.steps.slice(c.steps.findIndex((s: any) => String(s.value).endsWith(file)));
      assert.ok(after.some((s: any) => s.action === 'wait_for' && s.selector === '#rj-tabpanel'), `${c.key} waits for the first tab`);
      assert.ok(after.some((s: any) => s.action === 'assert_text' && s.must_contain === text), `${c.key} reads "${text}"`);
      assert.ok(!after.some((s: any) => s.selector === 'tr[data-id], .rj-state' || s.action === 'click'), `${c.key} waits for no list and presses nothing`);
    }
  });
  it('access reviews: reads per persona on the standing stack; the two writes only as refusals, and only on the throwaway API', () => {
    const all = SFS_API_CASES as any[];
    const of = (op: string) => all.filter((c) => c.tags.includes(`op:${op}`));
    for (const op of ['listAccessReviews', 'getAccessReview', 'createAccessReview', 'recordAccessReviewDecision']) {
      const cs = of(op);
      assert.ok(cs.length > 0, `cases for ${op}`);
      for (const c of cs) assert.ok(c.tags.includes('jira:GSFSE-2141') && c.tags.includes('jira:GSFSE-1902'), `${c.key} traces to the access-review stories`);
    }
    for (const op of ['createAccessReview', 'recordAccessReviewDecision']) {
      const personas = of(op).filter((c) => c.key.startsWith('SFS-AUTHZ-'));
      assert.ok(personas.some((c) => c.key.endsWith('-NOAUTH')), `${op} has a NOAUTH case`);
      for (const c of personas) {
        assert.ok(!/-(ADMIN|CHECKER)$/.test(c.key), `${c.key}: no persona allowed to write is sent`);
        const last = c.steps.at(-1);
        assert.ok([401, 403].includes(last.expected_status), `${c.key} expects a refusal`);
        assert.ok(String(last.url).startsWith('{{sandbox_api}}') && c.validationRules?.requires_vars?.includes('sandbox_api'), `${c.key} only on the throwaway API`);
      }
    }
    assert.ok(!all.some((c) => c.tags.includes('op:getExecutivePack') && c.tags.includes('read-only')), 'getExecutivePack never reads on a standing stack');
  });
  it('alert history: a seeded alert\'s history and the History tab, read-only, traced to GSFSE-1715 and GSFSE-1782', () => {
    const api: any = (SFS_API_CASES as any[]).find((c) => c.key === 'SFS-HISTORY-ALERT-SEEDED-RECORD');
    assert.ok(api, 'the seeded-record history case exists');
    assert.equal(api.steps.at(-1).url, '{{api}}/v1/alerts/{{alert_id}}/history');
    assert.equal(api.steps[1].save.alert_id, 'items.0.alert_id');
    const gui: any = (SFS_GUI_CASES as any[]).find((c) => c.key === 'SFS-GUI-ALERT-HISTORY-TAB');
    assert.ok(gui, 'the History tab case exists');
    // Record panes come from record.js: tab id rj-tab-<record>-history, panel rj-pnl-<record>-history (not tabhost's #rj-tabpanel).
    assert.ok(gui.steps.some((s: any) => s.action === 'click' && s.selector === '.rj-dock [role="tab"][id$="-history"]'));
    assert.ok(gui.steps.some((s: any) => s.action === 'wait_for' && s.selector === '.rj-dock [role="tabpanel"][id$="-history"]'));
    // A read history shows the toolbar's Refresh button whether the alert has entries or none; a refusal or not-found does not.
    assert.ok(gui.steps.some((s: any) => s.action === 'wait_for' && s.selector === '.rj-dock [role="tabpanel"][id$="-history"] .rj-toolbar [data-refresh]'));
    for (const c of [api, gui, ...(SFS_API_CASES as any[]).filter((x) => x.tags.includes('op:listAlertHistory'))]) {
      assert.ok(c.tags.includes('jira:GSFSE-1715') && c.tags.includes('jira:GSFSE-1782'), `${c.key} traces to the history stories`);
    }
  });
  it('a signed-in person reading a SCIM user expects the refusal the policy gives, not not-found', () => {
    const c: any = SFS_API_CASES.find((x) => x.key === 'SFS-API-SCIMGETUSER');
    assert.ok(c, 'SFS-API-SCIMGETUSER exists');
    assert.equal(c.steps.at(-1).expected_status, 403);
    assert.equal(c.expected, 'SFS refuses the person.');
  });
});

describe('GSFSE-1669 App Assist fills the window on every device', () => {
  const aas = (SFS_GUI_CASES as any[]).filter((c) => c.key.startsWith('SFS-AAS-RESP-'));
  const local = sfsEnvironments().find((e) => e.key === 'sfs-local')!;

  it('opens the six App Assist pages at 360x740, 768x1024 and 1440x900, read-only, on App Assist\'s own origin', () => {
    assert.equal(aas.length, 18);
    assert.deepEqual([...new Set(aas.map((c) => c.validationRules.viewport.width))].sort((a, b) => a - b), [360, 768, 1440]);
    for (const c of aas) {
      assert.ok(c.tags.includes('read-only') && c.tags.includes('jira:GSFSE-1669'), c.key);
      assert.deepEqual(c.validationRules.requires_vars, ['app_assist_web', 'app_assist_dev_sign_in'], c.key);
      assert.ok(c.steps.some((s: any) => s.action === 'assert_no_horizontal_overflow'), `${c.key} checks for sideways scrolling`);
      assert.ok(c.steps.every((s: any) => s.action !== 'navigate' || s.value.startsWith('{{app_assist_web}}/')), `${c.key} stays on App Assist`);
    }
    assert.equal(local.vars.app_assist_web, 'http://127.0.0.1:8789');
    assert.ok(!sfsEnvironments().find((e) => e.key === 'sfs-sbe-preprod')!.vars.app_assist_dev_sign_in, 'skipped where App Assist has no dev sign-in');
  });

  it('opens the menu through its button at 1100 px and below, and finds it beside the page wider; the sign-in page has neither', () => {
    const at = (w: number, code: string) => aas.find((c) => c.key === `SFS-AAS-RESP-${w}X${w === 360 ? 740 : w === 768 ? 1024 : 900}-${code}`)!;
    for (const w of [360, 768]) {
      const s = at(w, 'S57').steps;
      assert.ok(s.some((x: any) => x.action === 'click' && x.selector === '[data-aa-menu-toggle]'));
      assert.ok(s.some((x: any) => x.action === 'assert_attribute' && x.value === 'aria-expanded' && x.must_contain === 'true'));
      assert.ok(s.some((x: any) => x.action === 'wait_for' && x.selector === '.rj .topbar'));
    }
    const wide = at(1440, 'S57').steps;
    assert.ok(wide.some((x: any) => x.action === 'wait_for' && x.selector === '[data-aa-menu-toggle]' && x.state === 'hidden'));
    assert.ok(!wide.some((x: any) => x.action === 'click'));
    const gate = at(360, 'S55').steps;
    assert.ok(!gate.some((x: any) => x.action === 'click' || String(x.value).endsWith('/auth/sign-in')), 'the sign-in page is opened signed out');
  });
});

describe('GSFSE-1757 s27 for a persona with no rule actions', () => {
  it('signs in as auditsec, opens the packs link and reads the no-rule-actions state, with no tab and no row', () => {
    const c: any = (SFS_GUI_CASES as any[]).find((x) => x.key === 'SFS-GUI-S27-NO-RULE-ACTIONS');
    assert.ok(c && c.tags.includes('read-only') && c.tags.includes('jira:GSFSE-1757') && c.tags.includes('persona:auditsec'));
    assert.ok(c.steps.some((s: any) => s.action === 'type' && s.selector === '#username' && s.value === 'auditsec'));
    assert.ok(c.steps.some((s: any) => s.action === 'navigate' && s.value.endsWith('/s27-rule-packs.html?tab=packs')));
    assert.ok(c.steps.some((s: any) => s.action === 'assert_selector_text' && s.must_contain === 'Your access profile has no rule actions'));
    for (const sel of ['#rj-root [role="tab"]', '#rj-root tr[data-id]']) assert.ok(c.steps.some((s: any) => s.action === 'wait_for' && s.selector === sel && s.state === 'detached'), sel);
  });
});

describe('Stories the contract cases do not reach: GSFSE-1800, GSFSE-2132, GSFSE-1964', () => {
  const by = (k: string): any => (SFS_API_CASES as any[]).find((c) => c.key === k);
  const READS = ['SFS-MONITORING-REQUEST-COUNTERS-RISE', 'SFS-USERS-SORT-BY-EMAIL-REFUSED', 'SFS-LISTPREFS-KNOWN-LIST-DEFAULTS', 'SFS-LISTPREFS-UNKNOWN-LIST-404', 'SFS-LISTPREFS-NO-TOKEN-401'];
  const WRITES = ['SFS-LISTPREFS-SAVE-THEN-READ', 'SFS-WEBHOOK-DELIVERIES-FAILED-AND-STAGE'];

  it('reads only on the standing stack, and writes only on the throwaway API', () => {
    for (const k of READS) {
      const c = by(k);
      assert.ok(c && c.tags.includes('read-only') && !c.environment, k);
      assert.ok(c.steps.every((s: any) => s.method === 'GET' || s.url.endsWith('/v1/auth/dev-login')), `${k} only reads`);
    }
    for (const k of WRITES) {
      const c = by(k);
      assert.ok(c && c.tags.includes('sandbox-only') && c.environment === 'sfs-sandbox', k);
      assert.deepEqual(c.validationRules.requires_vars, ['sandbox_api'], k);
      assert.ok(c.steps.every((s: any) => s.url.startsWith('{{sandbox_api}}/')), `${k} stays on the throwaway API`);
    }
  });

  it('asks the request count to rise by the three reads, and checks each story\'s answer', () => {
    const m = by('SFS-MONITORING-REQUEST-COUNTERS-RISE').steps;
    assert.equal(m.filter((s: any) => s.url === '{{api}}/v1/alerts?limit=1').length, 3);
    assert.deepEqual(m.at(-1).expect_json[0], { path: 'request_counters.requests', min: '{{before}}+3' });
    assert.equal(by('SFS-USERS-SORT-BY-EMAIL-REFUSED').steps.at(-1).expect_json[0].equals, 'invalid_sort');
    assert.equal(by('SFS-LISTPREFS-UNKNOWN-LIST-404').steps.at(-1).expected_status, 404);
    assert.equal(by('SFS-LISTPREFS-NO-TOKEN-401').steps.at(-1).expected_status, 401);
    const d = by('SFS-WEBHOOK-DELIVERIES-FAILED-AND-STAGE').steps;
    assert.ok(d.some((s: any) => s.url.endsWith('?status=retrying') && s.expected_status === 422));
    assert.ok(d.some((s: any) => s.url.endsWith('?failure_stage=retrying') && s.expected_status === 200));
    assert.ok(d.some((s: any) => /203\.0\.113\./.test(s.body?.url || '')), 'the webhook points at a documentation address');
    for (const [k, t] of [['SFS-MONITORING-REQUEST-COUNTERS-RISE', 'jira:GSFSE-1800'], ['SFS-USERS-SORT-BY-EMAIL-REFUSED', 'jira:GSFSE-2132'], ['SFS-LISTPREFS-SAVE-THEN-READ', 'jira:GSFSE-1964']] as const) assert.ok(by(k).tags.includes(t), k);
  });
});

describe('GSFSE-1862: the five governed routes by persona, and step-up on the e-filing dispatch', () => {
  const baseline = JSON.parse(readFileSync(new URL('../apps/api/src/catalog/sfs-contract-baseline.json', import.meta.url), 'utf8'));
  const ops: Record<string, any> = Object.fromEntries(baseline.operations.map((o: any) => [o.operationId, o]));
  const cases = (SFS_API_CASES as any[]).filter((c) => c.tags.includes('jira:GSFSE-1862'));

  it('sends every call to the throwaway API only', () => {
    assert.equal(cases.length, 7);
    for (const c of cases) {
      assert.ok(c.environment === 'sfs-sandbox' && c.tags.includes('sandbox-only'), c.key);
      assert.ok(c.steps.every((s: any) => s.url.startsWith('{{sandbox_api}}/')), `${c.key} stays on the throwaway API`);
    }
  });

  it('expects what the contract baseline allows each persona on each route', () => {
    for (const c of cases.filter((x) => x.key.startsWith('SFS-GOVERNED-ROUTES-AS-'))) {
      const persona = c.steps[0].body.username;
      for (const s of c.steps.slice(1)) {
        const op = ops[s.description.split(' ')[0]];
        const allowed = op.allowedPersonas.includes(persona);
        assert.equal(s.expected_status, allowed ? (op.operationId === 'efilingDispatch' ? 404 : 200) : 403, `${c.key}: ${op.operationId}`);
        assert.ok(s.headers['idempotency-key'], `${c.key}: ${op.operationId} is keyed`);
      }
    }
  });

  it('waits out the step-up window with a read, then expects the refusal and an unsent filing', () => {
    const s = cases.find((c) => c.key === 'SFS-EFILING-DISPATCH-NEEDS-STEP-UP').steps;
    const wait = s.findIndex((x: any) => x.url.endsWith('/v1/auth/access-profile'));
    assert.equal(s[wait].method, 'GET');
    assert.ok(s[wait].poll.timeout_ms > 15 * 60000, 'the wait is longer than the 15-minute window');
    assert.deepEqual(s[wait + 1].expect_json.at(-1), { path: 'gate', equals: 'step_up' });
    assert.deepEqual(s.at(-1).expect_json, [{ path: 'filing.state', equals: 'approved' }]);
  });
});
