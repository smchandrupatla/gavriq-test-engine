// Sand Bench serves no screen without a signed-in session (KAN-2769), apart from the sign-in and legal
// pages. This proves the catalogue agrees: no case relies on anonymous access, and every screen has a refusal case.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SANDBENCH_ALL_CASES } from '../apps/api/src/catalog/sandbench-catalog.js';
import { gatedScreen } from '../apps/api/src/catalog/sandbench-require-sign-in.js';

type Step = { action?: string; url?: string; value?: unknown; selector?: string; follow_redirects?: boolean; expected_status?: unknown };
const stepsOf = (c: (typeof SANDBENCH_ALL_CASES)[number]) => (c.steps ?? []) as Step[];
const signsIn = (s: Step) => s.action === 'sign_in' || /session\/login/.test(s.url ?? '');
const assertsRefusal = (s: Step) => s.selector === '#gate #login' || s.follow_redirects === false;

describe('Sand Bench catalogue and the screen sign-in gate', () => {
  it('knows which addresses are screens that need a session', () => {
    assert.equal(gatedScreen({ value: '{{web}}/help.html' }), '/help.html');
    assert.equal(gatedScreen({ url: '{{web}}/rule-canvas/' }), '/rule-canvas/');
    assert.equal(gatedScreen({ value: '{{web}}/not-found.html' }), '/not-found.html');
    for (const open of ['{{web}}/', '{{web}}/?page=schemeDefinitions', '{{web}}/legal.html', '{{web}}/favicon.svg', '{{api}}/api/v1/x']) {
      assert.equal(gatedScreen({ value: open }), null, open);
    }
  });

  it('has no case that opens a screen without signing in or expecting to be refused', () => {
    const relying = SANDBENCH_ALL_CASES.filter((c) => {
      const steps = stepsOf(c);
      return steps.some((s) => gatedScreen(s)) && !steps.some(signsIn) && !steps.some(assertsRefusal);
    }).map((c) => c.key);
    assert.deepEqual(relying.slice(0, 10), [], `${relying.length} case(s) rely on anonymous access`);
  });

  it('signs in before it opens the screen', () => {
    for (const c of SANDBENCH_ALL_CASES) {
      const steps = stepsOf(c);
      const open = steps.findIndex((s) => gatedScreen(s));
      const signIn = steps.findIndex(signsIn);
      if (open >= 0 && signIn > open) assert.ok(steps.slice(0, signIn).some(assertsRefusal), `${c.key} opens a screen before it signs in`);
    }
  });

  it('has, for every screen any case opens, a case proving a visitor is sent to sign-in', () => {
    const screens = new Set(SANDBENCH_ALL_CASES.flatMap((c) => stepsOf(c).map((s) => gatedScreen(s))).filter(Boolean));
    const refused = new Set(SANDBENCH_ALL_CASES.filter((c) => stepsOf(c).some(assertsRefusal) && !stepsOf(c).some(signsIn)).flatMap((c) => stepsOf(c).map((s) => gatedScreen(s))));
    assert.ok(screens.size > 90, `only ${screens.size} screens found`);
    assert.deepEqual([...screens].filter((p) => !refused.has(p)), []);
  });

  // A screen loaded without a session calls the API on load, and Sand Bench counts each 401 against the client
  // address: sixty in a minute locks out every case that shares it. So each anonymous browser case brings its own.
  it('gives every anonymous browser case a client address of its own', () => {
    const anonymous = SANDBENCH_ALL_CASES.filter((c) => c.method === 'playwright' && (c.tags ?? []).includes('anonymous'));
    assert.ok(anonymous.length > 90, `only ${anonymous.length} anonymous browser cases found`);
    const addressOf = (c: (typeof anonymous)[number]) =>
      String((c.validationRules as { extra_http_headers?: Record<string, string> } | undefined)?.extra_http_headers?.['x-forwarded-for'] ?? '');
    assert.deepEqual(anonymous.filter((c) => !/^198\.(18|19)\.\d+\.\d+$/.test(addressOf(c))).map((c) => c.key).slice(0, 10), []);
    assert.equal(new Set(anonymous.map(addressOf)).size, anonymous.length, 'two cases share an address');
  });

  it('keeps every case key unique', () => {
    const keys = SANDBENCH_ALL_CASES.map((c) => c.key);
    assert.equal(new Set(keys).size, keys.length);
  });
});
