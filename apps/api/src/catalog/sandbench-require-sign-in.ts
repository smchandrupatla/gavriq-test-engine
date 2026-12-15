// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// Sand Bench serves no screen without a signed-in session (KAN-2769). This turns the assembled catalogue into one that
// agrees: cases that used to open a screen anonymously sign in first (or, over plain HTTP, expect to be refused), and
// every screen gets a case proving a visitor is sent to sign-in. Applied once, in sandbench-catalog.ts.
import { signInFor } from './sandbench-e2e-gui-cases.js';
import { syntheticClientAddress } from './sandbench-identity.js';
import { pageIdentity, pageIdentitySteps } from './sandbench-page-baseline.js';
import type { CaseDef } from './types.js';

type Step = { action?: string; url?: string; value?: unknown; selector?: string; follow_redirects?: boolean; [key: string]: unknown };

/** The pages the application serves to someone with no session: sign-in and the legal pages it links to. */
const OPEN_PAGES = new Set(['/index.html', '/legal.html', '/terms.html', '/privacy.html', '/cookies.html']);

const NO_SESSION_DATA: CaseDef['dataProfile'] = { profile: 'none (read-only)', data: 'No input data; the request carries no session.', source: 'n/a' };

/** The path of the screen a step opens, when that screen needs a session; null for anything else. */
export function gatedScreen(step: Step): string | null {
  const address = String(step.url ?? step.value ?? '');
  const path = /^\{\{web\}\}(\/[^?#]*)/.exec(address)?.[1];
  if (!path || OPEN_PAGES.has(path)) return null;
  return path.endsWith('.html') || path === '/rule-canvas/' || path === '/use-cases/' ? path : null;
}

const signsIn = (s: Step) => s.action === 'sign_in' || /session\/login/.test(s.url ?? '');
const assertsRefusal = (s: Step) => s.selector === '#gate #login' || s.follow_redirects === false;

/** Anonymous wording in a case that now signs in would tell the reader the opposite of what it does. */
const signedInWords = (text: string) => text
  .replace(/^A visitor\b/, 'A signed-in operator')
  .replace(/as an anonymous visitor/g, 'as the signed-in demo operator')
  .replace(/an anonymous visitor/g, 'a signed-in operator')
  .replace(/,? with no sign-in/g, ', after signing in')
  .replace(/without signing in/g, 'after signing in')
  .replace(/\bthe public\b/g, 'the');

function signedIn(c: CaseDef): CaseDef {
  const admin = (c.tags ?? []).includes('as-admin');
  const responsive = (c.tags ?? []).includes('cat:responsive');
  const own = (c.steps ?? []) as Step[];
  const named = own.some((s) => s.action === 'assert_title');
  // A signed-in check must not pass on whatever screen it happens to land on: name the screen it opened. Responsive
  // checks then wait for that heading instead of a fixed delay.
  const steps = own.flatMap((s): Step[] => {
    if (responsive && s.action === 'wait') return [];
    const path = s.action === 'navigate' ? gatedScreen(s) : null;
    return path && !named && pageIdentity(path) ? [s, ...(pageIdentitySteps(path, path) as Step[])] : [s];
  });
  return {
    ...c,
    name: signedInWords(c.name),
    objective: c.objective && signedInWords(c.objective),
    description: c.description && signedInWords(c.description),
    // The Selenium runner has no sign-in step, so those few screen checks run in the browser engine that does.
    method: 'playwright',
    steps: [...signInFor(admin), ...steps.map((s) => (typeof s.description === 'string' ? { ...s, description: signedInWords(s.description) } : s))],
    timeoutSeconds: Math.max(c.timeoutSeconds ?? 0, 120),
    tags: [...new Set([...(c.tags ?? []).filter((t) => t !== 'public' && t !== 'selenium'), 'signed-in', 'playwright'])],
  };
}

/** A plain-HTTP page check cannot sign in, so it becomes the same check in a signed-in browser. */
function asBrowserCheck(c: CaseDef): CaseDef {
  const steps = (c.steps ?? []) as Step[];
  return signedIn({
    ...c,
    steps: steps.flatMap((s) => {
      if (!gatedScreen(s)) return [s];
      const text = typeof s.expected_body_contains === 'string' && !/[<>="]/.test(s.expected_body_contains) ? s.expected_body_contains : null;
      return [
        { action: 'navigate', value: String(s.url), description: 'open the screen' },
        text ? { action: 'assert_text', expected: text, description: 'the screen shows its own content' }
          : { action: 'wait_for', selector: 'body', timeout_ms: 10000, description: 'the screen is painted' },
        { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the sign-in form is not shown' },
      ];
    }),
  });
}

/** The refusal itself carries the hardening headers: proven on a screen the route shield does not redirect first. */
const REFUSAL_HEADERS_CASE = (suiteKey: string): CaseDef => ({
  key: 'SB-SEC-SCREEN-REFUSAL-HEADERS',
  name: 'The redirect that refuses a visitor points at sign-in and carries the hardening headers',
  objective: 'A refusal must not be a weaker response than a page.',
  description: 'GET {{web}}/help.html with no cookie and do not follow: 302, Location carries ?next=, nosniff and frame options present. (help.html is a screen every build serves; /use-cases/ is only routed on builds that carry the page gate and answers 404 elsewhere, which hid the real finding.)',
  suiteKey,
  testType: 'ui',
  method: 'http',
  severity: 'high',
  priority: 'p1',
  preconditions: 'Sand Bench web and API containers up.',
  steps: [{ action: 'request', method: 'GET', url: '{{web}}/help.html', expected_status: 302, follow_redirects: false, description: 'ask for a screen with no session',
    expect_headers: [{ name: 'location', contains: '?next=' }, { name: 'x-content-type-options', contains: 'nosniff' }, { name: 'x-frame-options', contains: 'SAMEORIGIN' }] }],
  timeoutSeconds: 30,
  tags: ['e2e-gui', 'sand-bench', 'http', 'security', 'anonymous', 'gated'],
  expected: '302 to the sign-in screen with nosniff and SAMEORIGIN.',
  dataProfile: NO_SESSION_DATA,
} as CaseDef);

function refusalCase(path: string, suiteKey: string): CaseDef {
  const slug = path.replace(/\/$/, '-dir').replace(/\.html$/, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toUpperCase();
  return {
    key: `SB-SEC-SCREEN-REFUSED-${slug}`,
    name: `A visitor is refused ${path} (sent to sign-in)`,
    objective: `Prove the screen at ${path} is not served to anyone without a session.`,
    description: `Open {{web}}${path} in a browser that has no session. The sign-in form must appear in place of the screen.`,
    suiteKey,
    testType: 'ui',
    method: 'playwright',
    severity: 'critical',
    priority: 'p0',
    preconditions: 'Sand Bench web and API containers up.',
    steps: [
      { action: 'navigate', value: `{{web}}${path}`, description: `open ${path} as an anonymous visitor` },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the sign-in form is shown instead of the screen' },
    ],
    timeoutSeconds: 45,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'security', 'anonymous', 'gated'],
    expected: 'The visitor sees the sign-in form, not the screen.',
    dataProfile: NO_SESSION_DATA,
  } as CaseDef;
}

/**
 * A browser case with no session brings its own client address. The screen's scripts call the API on load, those calls
 * answer 401, and Sand Bench counts every 401 against the address: sixty in a minute refuses every case that shares it.
 */
function fromOwnAddress(c: CaseDef): CaseDef {
  if (c.method !== 'playwright' || !(c.tags ?? []).includes('anonymous')) return c;
  const rules = (c.validationRules ?? {}) as { extra_http_headers?: Record<string, string> };
  if (rules.extra_http_headers?.['x-forwarded-for']) return c;
  return { ...c, validationRules: { ...rules, extra_http_headers: { ...rules.extra_http_headers, 'x-forwarded-for': syntheticClientAddress(c.key) } } };
}

/** The catalogue as the gated application needs it: signed-in cases, plus a refusal case per screen. */
export function withSignInGate(cases: CaseDef[]): CaseDef[] {
  const screens = new Map<string, string>();
  for (const c of cases) for (const s of (c.steps ?? []) as Step[]) { const p = gatedScreen(s); if (p && !screens.has(p)) screens.set(p, c.suiteKey); }
  const adapted = cases.flatMap((c) => {
    const steps = (c.steps ?? []) as Step[];
    // An API check that also fetched its screen over plain HTTP: that request carries no session (the runner keeps no
    // cookies), so it would now read the sign-in page and prove nothing. The screen is covered by the browser cases.
    if (c.method === 'http' && steps.some(signsIn) && steps.some((s) => gatedScreen(s))) return [{ ...c, steps: steps.filter((s) => !gatedScreen(s)) }];
    if (!steps.some((s) => gatedScreen(s)) || steps.some(signsIn) || steps.some(assertsRefusal)) return [c];
    if (c.method !== 'http') return [signedIn(c)];
    // A header check on a gated screen would now read the sign-in page's headers, which its own cases cover.
    const checksHeaders = steps.some((s) => Array.isArray(s.expect_headers) && s.expect_headers.some((h) => !/content-type/i.test(String((h as { name?: unknown }).name))));
    return checksHeaders ? [] : [asBrowserCheck(c)];
  });
  const suite = screens.values().next().value;
  const all = suite === undefined ? adapted : [...adapted, ...[...screens].map(([path, key]) => refusalCase(path, key)), REFUSAL_HEADERS_CASE(suite)];
  return all.map(fromOwnAddress);
}
