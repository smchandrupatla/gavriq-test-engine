/**
 * Sand Bench browser checks: the App Assist companion app ({{appAssist}}) as a visitor who has not signed in.
 *
 * Written 2026-12-23 from the product source of the build under test (read-only copy sbe-local-stack). Nothing here
 * was observed on a running stack (it was being rebuilt), so a first run is the proof. Where each fact was read:
 *   - The sign-in page, the sign-out address and the return address: apps/app-assist/server.mjs
 *     (denyUnauthenticated, handleLogin, the /logout route) and apps/app-assist/access.mjs (loginPage, safeNext).
 *
 * Why only the visitor's view is checked here (decided 2026-12-23). Every App Assist page except /health and /login
 * needs App Assist's own sign-in. That sign-in (server.mjs accountSignIn) signs in to the application with the typed
 * account and then signs that session out again with POST /api/v1/session/logout, and in this build signing out ends
 * EVERY live session of that account in the tenant (apps/api/src/app.ts session/logout -> revokeMembershipSessions in
 * apps/api/src/modules/sessions.ts; only the public-demo profile skips it, and it is not on locally). The only
 * administrator a local worker can type is its own lane administrator (gpw-admin-N, apps/worker/src/identity-lane.ts
 * dedicatedVars), which every other administrator case running on that worker at the same time is signed in as (a
 * worker runs up to three at once and nothing in the claim keeps a case alone on its worker,
 * apps/api/src/routes/executions.ts admitExecution). App Assist's other way in, its access token
 * (APP_ASSIST_ACCESS_TOKEN), is not given to the engine. So 16 signed-in page checks written for this file were taken
 * out; they are kept outside the catalogue until App Assist can be entered without ending the account's other sessions.
 *
 * The case below types nothing into the sign-in form. It opens /logout first, which only clears App Assist's own
 * cookie (the route calls nothing in the application), so a cookie left by an earlier case can never decide what it
 * sees. Nothing is created, changed or removed.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

const FILE = 'apps/api/src/catalog/sandbench-new-gui-appassist-cases.ts';
const SUITE_KEY = 'sb-new-gui-appassist';

export const SB_NEW_GUI_AA_SUITE: SuiteDef = {
  key: SUITE_KEY,
  name: 'App Assist: what a visitor who has not signed in sees',
  description:
    'The App Assist companion app shows nothing to a person who has not signed in: it shows its own sign-in page instead, asks for an administrator account and remembers the page that was asked for.',
  typeKey: 'e2eGui',
  category: 'qa',
};

type Step = Record<string, unknown>;

const BROWSER = { browser: 'chromium', viewport: { width: 1440, height: 1000 } };
const SIGN_IN_BUTTON = 'form:has(#username) button[type="submit"]';

/** Clear App Assist's own cookie so the case always starts as a visitor. Calls nothing in the application. */
const START_SIGNED_OUT: Step[] = [
  { action: 'navigate', value: '{{appAssist}}/logout',
    description: 'start signed out of App Assist (this only clears App Assist\'s own cookie)',
    text: 'Open the App Assist sign-out address so the case starts signed out', expected_text: 'App Assist shows its sign-in page.' },
  { action: 'wait_for', selector: SIGN_IN_BUTTON, timeout_ms: 45000,
    description: 'the App Assist sign-in form is shown',
    text: 'Wait until the App Assist sign-in form appears', expected_text: 'The sign-in form with its "Sign in" button is shown.' },
];

const VISITOR_DATA: CaseDef['dataProfile'] = {
  profile: 'none (read-only)',
  data: 'No input data; App Assist is opened by a visitor who has not signed in.',
  source: 'n/a',
};

const READS_ONLY: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'reads-baseline',
  detail: 'The case only reads pages App Assist ships, or is refused in the page before anything is sent; it creates nothing, so there is nothing to remove.',
};

const COMMON = {
  suiteKey: SUITE_KEY, testType: 'ui' as const, method: 'playwright' as const,
  timeoutSeconds: 240, validationRules: BROWSER,
  owner: 'Quality assurance team', component: 'App Assist', estimatedDuration: '1-5m' as const,
  flakinessNotes: 'The first page App Assist serves can take half a minute or more on a busy machine; every wait in this case allows for that.',
  knownWorkarounds: 'Run the case again once App Assist answers quickly.',
};

const C: CaseDef[] = [
  {
    ...COMMON,
    key: 'SB-GUI-AA-VISITOR-SENT-TO-SIGN-IN-REMEMBERS-PAGE',
    name: 'A visitor who opens an App Assist page is shown the sign-in page, which remembers the page asked for',
    objective:
      'Confirm a person who has not signed in cannot see an App Assist page: asking for the Use case map shows the App Assist sign-in page instead, which asks for an administrator account, offers an optional authenticator code, and keeps the page that was asked for so the person can be taken there after signing in.',
    description:
      'Open {{appAssist}}/logout (clears aa_session, 303 to /login), then {{appAssist}}/use-case-map.html with no cookie: denyUnauthenticated answers 302 to /login?next=%2Fuse-case-map.html (apps/app-assist/server.mjs). loginPage (apps/app-assist/access.mjs) renders title "App Assist sign in", h1 "App Assist", the text "Sign in with a Sand Bench administrator account.", the label "Authenticator code (if your account has one)" and a hidden input name="next" whose value is safeNext(next) = "/use-case-map.html". No sign-in is attempted, so no session of any account is touched.',
    severity: 'high', priority: 'p1',
    preconditions: 'App Assist is running and requires a sign-in (the normal setting). The browser has not signed in to App Assist.',
    steps: [
      ...START_SIGNED_OUT,
      { action: 'navigate', value: '{{appAssist}}/use-case-map.html',
        description: 'ask for the Use case map while signed out', text: 'Open the Use case map page without signing in',
        expected_text: 'App Assist shows its sign-in page instead of the map.' },
      { action: 'wait_for', selector: SIGN_IN_BUTTON, timeout_ms: 45000,
        description: 'the sign-in page is shown', text: 'Wait until the sign-in form appears', expected_text: 'The sign-in form is shown.' },
      { action: 'assert_title', expected: 'App Assist sign in',
        description: 'the browser tab names the sign-in page', text: 'Check the browser tab', expected_text: 'The tab title reads "App Assist sign in".' },
      { action: 'assert_selector_text', selector: 'main', expected: 'Sign in with a Sand Bench administrator account.',
        description: 'the page says who may sign in', text: 'Check the page says only administrators may sign in',
        expected_text: 'The page reads "Sign in with a Sand Bench administrator account."' },
      { action: 'assert_selector_text', selector: 'label[for="code"]', expected: 'Authenticator code (if your account has one)',
        description: 'an authenticator code can be given when the account has one', text: 'Check the optional authenticator code box is offered',
        expected_text: 'The label reads "Authenticator code (if your account has one)".' },
      { action: 'assert_attribute', selector: 'form:has(#username) input[name="next"]', value: 'value', must_contain: '/use-case-map.html',
        description: 'the form remembers the page that was asked for', text: 'Check the form remembers the page asked for',
        expected_text: 'The form will return the person to the Use case map after signing in.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'app-assist', 'anonymous', 'negative'],
    dataProfile: VISITOR_DATA,
    atomicityNote: READS_ONLY,
    expected: 'The sign-in page is shown in place of the Use case map and remembers the Use case map as the page to return to.',
    commonFailureCauses: 'App Assist was started in its open mode (no sign-in), so the map is shown directly; or the sign-in page wording changed.',
  },
];

export const SB_NEW_GUI_AA_CASES: CaseDef[] = tagSource(FILE, C);
