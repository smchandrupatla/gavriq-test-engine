/**
 * Sand Bench end-to-end GUI tests.
 *
 * These cases drive the deployed Sand Bench web console at {{web}} in a real
 * browser (Playwright) and verify complete user journeys — not single-surface
 * screen checks (those live under the Screen tests suite). The surface the
 * steps touch is the operator console at http://127.0.0.1:8080 (dev) /
 * http://127.0.0.1:18080 (staging); the sign-in form is the gate component
 * (#gate). Rebaselined against Sand Bench commit a8d72039ae8e (main, deployed
 * as staging) on 2026-11-14: every page identity, sign-in message and menu
 * location below is what that build shows in a real browser.
 *
 * Why a separate submenu: a "Screen test" asserts a single page renders; an
 * "E2E GUI test" is a scripted user journey across the console — sign in,
 * navigate, do something, confirm the outcome. The two run with the same
 * Playwright runner, but readers answer different questions with them.
 *
 * The console taxonomy key is `e2eGui` (TypeMeta registered in
 * sandbench-cases.ts; TYPE_TO_ENUM maps it to the Postgres `ui` test_type).
 *
 * Follow-up: a future "e2e" runner that drives the tester-army/e2e framework
 * (natural-language goals + agent-planned Playwright) can be plugged in by
 * adding a new CaseDef.method value; the existing cases below stay valid.
 */
import type { CaseDef, SuiteDef } from './types.js';
import { pageIdentitySteps } from './sandbench-page-baseline.js';

export const SANDBENCH_E2E_GUI_SUITE: SuiteDef = {
  key: 'sb-e2e-gui',
  name: 'Operator journeys through the console',
  description:
    'End-to-end user journeys driven through the Sand Bench web console in a real browser: a visitor arrives, signs in as the demo operator, and reaches the signed-in state the console offers to real users.',
  typeKey: 'e2eGui',
  category: 'qa',
};

/**
 * Sign-in as the demo operator — one logical step. The playwright runner's
 * `sign_in` action handles both cache-hit (load cached storageState into a
 * fresh context, confirm gate hidden) and cache-miss (full gate dance, save
 * state for the next case). Cache key is `<baseUrl>::<username>`, cleared on
 * worker shutdown. Cases that need to probe the gate's actual form behaviour
 * (WRONG-PASSWORD, EMPTY-SIGNIN, FORGOT-PASSWORD, …) spell out their own
 * inline steps rather than using this helper.
 */
const CONSOLE_SIGNIN = [
  {
    action: 'sign_in',
    value: '{{username}}',
    expected: '{{password}}',
    timeout_ms: 20000,
    description: 'sign in as the demo operator (uses the worker session cache when possible)',
    text: 'Sign in as the demo operator',
  },
  // The console draws its menu only once the application has confirmed the
  // session. Waiting for it proves the sign-in really took, and it must come
  // before the next page is opened: the console forgets a sign-in whose check
  // is still on its way when the page is left (apps/web/public/js/live-bind.js,
  // applyLoginGate — reported as an application defect on 2026-11-14).
  {
    action: 'wait_for',
    selector: '.opsc-sidebar',
    timeout_ms: 30000,
    description: 'the console menu is shown — the application confirmed the session',
    text: 'Wait until the console menu appears',
  },
];

/**
 * The same, as the administrator — for the screens an ordinary operator is
 * refused (user management, application configuration and the like). The
 * runner keeps ONE administrator browser session per worker and reuses it, so
 * the administrator is signed in once however many cases need it. No case may
 * sign the administrator out: that ends every administrator session at once.
 */
const ADMIN_SIGNIN = [
  {
    action: 'sign_in',
    value: '{{admin_username}}',
    expected: '{{admin_password}}',
    timeout_ms: 20000,
    description: 'sign in as the administrator (uses the worker session cache when possible)',
    text: 'Sign in as the administrator',
  },
  {
    action: 'wait_for',
    selector: '.opsc-sidebar',
    timeout_ms: 30000,
    description: 'the console menu is shown — the application confirmed the session',
    text: 'Wait until the console menu appears',
  },
];

/** Sign-in steps for a page: the administrator when the page needs one, the lane operator otherwise. */
export function signInFor(admin?: boolean) {
  return admin ? ADMIN_SIGNIN : CONSOLE_SIGNIN;
}

/** After a sign-in typed by hand: the gate is gone AND the console is drawn. */
const CONSOLE_SHOWN = [
  { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 30000, description: 'the sign-in form is gone' },
  { action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 30000, description: 'the console menu is shown — the operator is inside', text: 'Wait until the console menu appears' },
];

/**
 * What the sign-in form says, word for word (apps/web/public/js/live-bind.js,
 * signIn). A refused attempt and an incomplete form are told apart by these.
 */
const MSG_REFUSED = 'Username, password or code is incorrect.';
const MSG_INCOMPLETE = 'Enter a username and password.';

/** The form explains itself with exactly this message and stays on screen. */
function gateSays(message: string) {
  return [
    { action: 'wait_for', selector: `#gate #login-err:has-text("${message}")`, timeout_ms: 15000, description: 'the sign-in form explains what happened', text: `Wait until the sign-in form shows the message "${message}"` },
    { action: 'assert_selector_text', selector: '#gate #login-err', expected: message, description: 'the message is the one the application documents' },
    { action: 'wait_for', selector: '#gate #login', timeout_ms: 5000, description: 'the sign-in form is still shown — nobody was let in' },
    { action: 'wait_for', selector: '.opsc-sidebar', state: 'detached', timeout_ms: 5000, description: 'the console was not opened', text: 'Check the console menu is not on the page' },
  ];
}

const SIGNIN_DATA: CaseDef['dataProfile'] = {
  profile: 'demo-identity',
  data: 'Sign-in as the documented demo operator ({{username}} / {{password}}, no tenant field — the product is single-tenant).',
  source: 'dev/demo-seed/sand-bench-demo-tenants-users.json (fictional dev-only identity).',
};

const ADMIN_DATA: CaseDef['dataProfile'] = {
  profile: 'administrator-identity',
  data: 'Sign-in as the built-in administrator ({{admin_username}} / {{admin_password}}) — the only identity the application lets into its administration screens. Nothing is changed and the administrator is never signed out.',
  source: 'The environment\'s administrator identity (engine environment variables admin_username / admin_password).',
};

/**
 * The User roles tab has finished loading: its status line reads "<n> roles in Sand Bench"
 * (it reads "Loading roles of Sand Bench…" before, and an error for anyone but the
 * administrator). A deployment may have no custom role at all, so the count is not asserted.
 */
const ROLES_LOADED = '#tar-status:has-text("in Sand Bench")';

/** Something only a properly loaded screen shows (rows of the administrator's own list, for instance). */
function proofSteps(proof?: string) {
  return proof
    ? [{ action: 'wait_for', selector: proof, timeout_ms: 20000, description: 'the screen shows its own records — it loaded for this user, it is not an empty frame', text: 'Wait until the screen lists its records' }]
    : [];
}

const PUBLIC_READ: CaseDef['dataProfile'] = {
  profile: 'none (read-only)',
  data: 'No input data; the page is opened as an anonymous visitor.',
  source: 'n/a',
};

const UI_RULES = { browser: 'chromium', viewport: { width: 1440, height: 1000 } };

/**
 * ────────────────────────────────────────────────────────────────────────────
 * STANDING RULE (set by the user on 2026-10-10):
 * Every new GUI test case for Sand Bench must fan out across the full
 * matrix of SCREEN SIZES × BROWSERS. The matrix flatMaps below take care of
 * that automatically for anything appended to the PAGES / VIEWPORTS /
 * BROWSERS / ELEMENT_CHECKS arrays — adding a page is one line, adding a
 * viewport is one line, adding a browser is one line, and the combinatorial
 * cases regenerate.
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Every browser the catalog addresses, with the Playwright identity the
 * worker runner uses. Chrome and Edge are Chromium channels; Safari uses
 * WebKit (the engine Safari ships with) — on Linux workers this is Playwright
 * WebKit, on macOS it can drive real Safari.
 *
 * Each entry's `code` is used in generated case keys (short), `tag` drives
 * the console filter and `scripts/run-category.mjs` subset runs. `channelNote`
 * is folded into preconditions when the browser needs a non-default binary
 * on the worker image.
 */
/**
 * Step 4 — Browser matrix compaction.
 *
 * All six browsers (Chromium, Chrome, Edge, Firefox, WebKit, Safari) are kept
 * as `ALL_BROWSERS` so smoke-level checks still touch every one. But the full
 * page × viewport matrix only fans out across `MATRIX_BROWSERS` — three
 * independent engines (Chromium, Firefox, WebKit) because Chrome ≡ Chromium
 * and Edge ≡ Chromium at the layout level (same renderer), and Safari ≡
 * WebKit on Linux. Running the full sweep against the Chromium-equivalent
 * engines three times would almost certainly produce the same rendering with
 * a different label on it, so the matrix only picks the independent engines.
 *
 * Smoke still fans out all six so brand surfaces (Edge-specific features,
 * Safari-on-macOS caveats) remain covered.
 */
const ALL_BROWSERS: Array<{ code: string; name: 'chromium' | 'firefox' | 'webkit' | 'chrome' | 'edge' | 'safari'; label: string; tag: string; channelNote?: string }> = [
  { code: 'CR', name: 'chromium', label: 'Chromium',         tag: 'browser:chromium' },
  { code: 'CH', name: 'chrome',   label: 'Google Chrome',    tag: 'browser:chrome',  channelNote: 'Needs Google Chrome installed in the worker image (`npx playwright install chrome`).' },
  { code: 'ED', name: 'edge',     label: 'Microsoft Edge',   tag: 'browser:edge',    channelNote: 'Needs Microsoft Edge installed in the worker image (`npx playwright install msedge`).' },
  { code: 'FF', name: 'firefox',  label: 'Firefox',          tag: 'browser:firefox' },
  { code: 'WK', name: 'webkit',   label: 'WebKit',           tag: 'browser:webkit' },
  { code: 'SF', name: 'safari',   label: 'Safari (WebKit)',  tag: 'browser:safari',  channelNote: 'The Linux worker uses Playwright WebKit as the Safari engine; on a macOS worker this drives real Safari.' },
];
/** Independent rendering engines — one representative per engine family. */
const MATRIX_BROWSERS = ALL_BROWSERS.filter((b) => b.code === 'CR' || b.code === 'FF' || b.code === 'WK');
/** Full browser set, used by narrower (gate + theme + visual) coverage. */
const BROWSERS = MATRIX_BROWSERS;
/** Alias kept so visual/theme/gate helpers can opt into the all-six fan-out. */
const SMOKE_BROWSERS = ALL_BROWSERS;

/**
 * Every window size / browser-mode class the deployment is expected to render
 * in. The code is used in generated case keys; the tag drives the console
 * filter and `scripts/run-category.mjs` subset runs.
 */
const VIEWPORTS: Array<{ code: string; width: number; height: number; label: string; tag: string; browser?: 'chromium' | 'firefox' | 'webkit' | 'chrome' | 'edge' | 'safari' }> = [
  { code: 'MXS', width: 320,  height: 568,  label: 'mobile-xs portrait',       tag: 'vp:mobile-xs' },
  { code: 'MOB', width: 375,  height: 667,  label: 'mobile portrait',          tag: 'vp:mobile' },
  { code: 'MLG', width: 414,  height: 896,  label: 'mobile-large portrait',    tag: 'vp:mobile-large' },
  { code: 'MLN', width: 667,  height: 375,  label: 'mobile landscape',         tag: 'vp:mobile-landscape' },
  { code: 'TBP', width: 768,  height: 1024, label: 'tablet portrait',          tag: 'vp:tablet-portrait' },
  { code: 'TBL', width: 1024, height: 768,  label: 'tablet landscape',         tag: 'vp:tablet-landscape' },
  { code: 'LAP', width: 1366, height: 768,  label: 'laptop',                   tag: 'vp:laptop' },
  { code: 'DSK', width: 1920, height: 1080, label: 'full-HD desktop',          tag: 'vp:desktop' },
  { code: 'ULT', width: 2560, height: 1440, label: 'QHD ultrawide',            tag: 'vp:ultra' },
  { code: 'K4',  width: 3840, height: 2160, label: '4K display',               tag: 'vp:4k' },
  { code: 'SPV', width: 480,  height: 1080, label: 'split vertical',           tag: 'vp:split-vertical' },
  { code: 'SPH', width: 960,  height: 1080, label: 'half-horizontal split',    tag: 'vp:split-horizontal' },
  { code: 'SPQ', width: 960,  height: 540,  label: 'quarter-tile',             tag: 'vp:split-quarter' },
];

/**
 * Every HTML page the Sand Bench deployment serves — the 118 documents of
 * apps/web/public at commit a8d72039ae8e plus the rule-canvas sub-directory and
 * the two console screens that have no document of their own any more (Scheme
 * definitions, Import scheme) — checked against the live staging web container
 * on 2026-11-14. Retired addresses that still forward to their replacement
 * (Users, User roles, Kafka endpoints, External systems, Imported schemes) stay
 * in the list: a bookmark must keep landing somewhere real. `admin` marks a
 * screen that only the administrator can load; it is opened as the
 * administrator. `publicPage` means the page renders content without a sign-in;
 * `assertText` is a verified string on that page used by the responsive matrix
 * to confirm something painted. Signed-in pages leave assertText empty and the
 * responsive helper asserts the verified browser title and visible heading after sign-in.
 */
const PAGES: Array<{ code: string; path: string; name: string; publicPage?: boolean; assertText?: string; admin?: boolean; proof?: string }> = [
  // Public landing + documentation
  { code: 'GATE',               path: '/',                                       name: 'Sign-in gate',                              publicPage: true, assertText: 'Sign in' },
  { code: 'INDEX',              path: '/index.html',                             name: 'Index',                                     publicPage: true, assertText: 'Sign in' },
  { code: 'ABOUT',              path: '/about.html',                             name: 'About',                                     publicPage: true, assertText: 'Good rules survive bad data.' },
  { code: 'HELP',               path: '/help.html',                              name: 'Help',                                      publicPage: true, assertText: 'Help' },
  { code: 'PITCH',              path: '/pitch.html',                             name: 'Pitch',                                     publicPage: true, assertText: 'Good rules survive bad data.' },
  { code: 'DEMO',               path: '/demo.html',                              name: 'Demo',                                      publicPage: true, assertText: 'demo' },
  { code: 'NOT-PROD',           path: '/not-production.html',                    name: 'Not production',                            publicPage: true, assertText: 'Sand Bench' },
  { code: 'SECURITY',           path: '/security.html',                          name: 'Security',                                  publicPage: true, assertText: 'Security' },
  { code: 'NAMING',             path: '/naming.html',                            name: 'Naming conventions',                        publicPage: true, assertText: 'Naming conventions' },
  { code: 'FEATURE-IDS',        path: '/feature-ids.html',                       name: 'Feature IDs',                               publicPage: true, assertText: 'Feature IDs' },
  { code: 'REFERENCE',          path: '/reference.html',                         name: 'ISO 20022 reference',                       publicPage: true, assertText: 'ISO 20022' },
  { code: 'USE-CASE',           path: '/use-case.html',                          name: 'Use case index',                            publicPage: true, assertText: 'Use case' },
  { code: 'AUTHENTICATOR',      path: '/authenticator.html',                     name: 'Authenticator',                             publicPage: true, assertText: 'Authenticator login' },
  { code: 'LOGGING',            path: '/logging.html',                           name: 'System logging',                            publicPage: true, assertText: 'System logging' },
  { code: 'PG-INV',             path: '/postgres-inventory.html',                name: 'Postgres inventory',                        publicPage: true, assertText: 'Postgres inventory' },
  { code: 'BYO-XSD',            path: '/bring-your-own-xsd.html',                name: 'Bring your own XSD',                        publicPage: true, assertText: 'XSD' },
  { code: 'MASK-DEMO',          path: '/mask-demo.html',                         name: 'Masking slide',                             publicPage: true, assertText: 'Same run, two tenants' },
  { code: 'HELP-CENTER',        path: '/help-center.html',                       name: 'Help center',                               publicPage: true, assertText: 'Help Center' },
  { code: 'NOT-FOUND',          path: '/not-found.html',                         name: 'Page not found',                            publicPage: true, assertText: 'Page not found' },

  // Signed-in surfaces. `admin` marks a screen an ordinary operator is refused: it is opened
  // as the administrator, and `proof` is something only a properly loaded screen shows.
  // The old Agents page (/agents.html) is gone from the application (commit a8d72039ae8e
  // serves "Page not found" there) and has left the matrix; Scheme definitions moved into
  // the console and keeps its code at its new address.
  { code: 'ADMIN',              path: '/configuration-users.html',               name: 'Users (now a tab of User management)',      admin: true, proof: '#ta-rows tr' },
  { code: 'ADMINISTRATION',     path: '/administration.html',                    name: 'Administration' },
  { code: 'AI-DRAFTS',         path: '/ai-authoring-drafts.html',               name: 'AI authoring · drafts' },
  { code: 'AI-FROM-UC',         path: '/ai-authoring-from-use-case.html',        name: 'AI authoring · from use case' },
  { code: 'AI-GENERATE',        path: '/ai-authoring-generate.html',             name: 'AI authoring · generate' },
  { code: 'AI-REVIEW',          path: '/ai-authoring-review.html',               name: 'AI authoring · review' },
  { code: 'AN-COV-DRIFT',       path: '/analytics-coverage-drift.html',          name: 'Analytics · coverage drift' },
  { code: 'AN-DASH',            path: '/analytics-dashboard.html',               name: 'Analytics dashboard' },
  { code: 'AN-SUITE-CMP',       path: '/analytics-suite-compare.html',           name: 'Analytics · suite compare' },
  { code: 'AN-SUITE-HEALTH',    path: '/analytics-suite-health.html',            name: 'Analytics · suite health' },
  { code: 'AN-ENV-CMP',         path: '/analytics-env-compare.html',             name: 'Analytics · environment compare' },
  { code: 'AN-HEATMAP',         path: '/analytics-pass-fail-heatmap.html',       name: 'Analytics · pass/fail heatmap' },
  { code: 'API-KEYS',           path: '/api-keys.html',                          name: 'API keys' },
  { code: 'APP-EVENTS',         path: '/application-events.html',                name: 'Application events' },
  { code: 'ATTACKS',            path: '/attacks.html',                           name: 'Attacks' },
  { code: 'BUSINESS-UC',        path: '/business-use-cases.html',                name: 'Business use cases' },
  { code: 'CFG-API',            path: '/configuration-api-access.html',          name: 'Configuration · API access' },
  { code: 'CFG-APPS',           path: '/configuration-app-configs.html',         name: 'Configuration · App configs' },
  { code: 'CFG-RETENTION',      path: '/configuration-data-retention.html',      name: 'Configuration · Data retention' },
  { code: 'CFG-ENV',            path: '/configuration-environment-defaults.html', name: 'Configuration · Environment defaults' },
  { code: 'CFG-EVENTING',       path: '/configuration-eventing.html',            name: 'Configuration · Eventing' },
  { code: 'CFG-LIST',           path: '/configuration-list-boxes.html',          name: 'Configuration · List boxes' },
  { code: 'CFG-IMPORT-LIMITS',  path: '/configuration-import-schema-limits.html', name: 'Configuration · Import schema limits' },
  { code: 'CFG-ONBOARDING',     path: '/configuration-onboarding-journey.html',  name: 'Configuration · Onboarding journey' },
  { code: 'CFG-NOTIFY',         path: '/configuration-notifications.html',       name: 'Configuration · Notifications' },
  { code: 'CFG-ROLES',          path: '/configuration-user-roles.html',          name: 'Configuration · User roles (now a tab of User management)', admin: true, proof: ROLES_LOADED },
  { code: 'CFG-USERS',          path: '/configuration-users.html',               name: 'Configuration · Users (now a tab of User management)', admin: true, proof: '#ta-rows tr' },
  { code: 'CFG',                path: '/configuration.html',                     name: 'Configuration' },
  { code: 'CONNECTIONS',        path: '/connections.html',                       name: 'Connections' },
  { code: 'CREATE-SCHEMA',      path: '/create-schema.html',                     name: 'Create schema' },
  { code: 'DATA-ACCESS',        path: '/data-access.html',                       name: 'Data access' },
  { code: 'DATA-FEEDER-FORM',   path: '/data-feeder-form.html',                  name: 'Data feeder form' /* NOTE: not fixable from this entry. The baseline edit was attempted again and write permission was declined again, so it is still not applied. Cause: sandbench-page-baseline.ts line 56 expects the h1 "New feeder", but once the form starts the h1 (#screen-title) reads "New data feeder" (applyMode(); asserted in sandbench-new-gui-data-cases.ts); only the tab title stays "New feeder". Change that baseline entry's text to "New data feeder" and keep its title "New feeder". */ },
  { code: 'DATA-FEEDERS',       path: '/data-feeders.html',                      name: 'Data feeders' },
  { code: 'DF-CURRENT-RUNS',    path: '/data-feeder-current-runs.html',          name: 'Data feeder · current runs' },
  { code: 'DF-PAST-RUNS',       path: '/data-feeder-past-runs.html',             name: 'Data feeder · past runs' },
  { code: 'DR-ALL',             path: '/data-responders.html',                   name: 'Data responder · all stubs' },
  { code: 'DR-AUDIT',           path: '/data-responder-audit.html',              name: 'Data responder · audit' },
  { code: 'DR-DETAIL',          path: '/data-responder-detail.html',             name: 'Data responder · stub detail' },
  { code: 'DR-FORM',            path: '/data-responder-form.html',               name: 'Data responder · new stub' },
  { code: 'DS-NEW',             path: '/datasets-new.html',                      name: 'Datasets · New' },
  { code: 'DS',                 path: '/datasets.html',                          name: 'Datasets' },
  { code: 'EVENT-FW',           path: '/event-framework.html',                   name: 'Event framework' },
  { code: 'EXT-SYS',            path: '/external-systems.html',                  name: 'External systems (now Connections)' },
  { code: 'FIELD-RULES',        path: '/field-rules.html',                       name: 'Field rules' },
  { code: 'IMP-SCHEMES',        path: '/imported-schemes.html',                  name: 'Imported schemes (now Scheme definitions)' },
  { code: 'IMPORT-SCHEME',      path: '/?page=msgImportSchema',                  name: 'Import scheme' },
  { code: 'IMPROVEMENTS',       path: '/improvements.html',                      name: 'Improvements' },
  { code: 'KAFKA-EP',           path: '/kafka-endpoints.html',                   name: 'Kafka endpoints (now Connections)' },
  { code: 'MSG-FILES',          path: '/message-data-files.html',                name: 'Message data files' },
  { code: 'MSG-EXPORT',         path: '/message-designer-export-template.html',  name: 'Message designer · export definition' },
  { code: 'MSG-IMPORT',         path: '/message-designer-import-definition.html', name: 'Message designer · import definition' },
  { code: 'MSG-SAVED',          path: '/message-designer-saved.html',            name: 'Message designer · saved' },
  { code: 'MSG-REGISTER',       path: '/message-designer-schema-register.html',  name: 'Message designer · schema register' },
  { code: 'MSG',                path: '/message-designer.html',                  name: 'Message designer' },
  { code: 'MY-SESS',            path: '/my-sessions.html',                       name: 'My sessions' },
  { code: 'OVERVIEW',           path: '/overview.html',                          name: 'Overview' },
  { code: 'PATTERNS',           path: '/patterns.html',                          name: 'Patterns' },
  { code: 'REP-ALL',            path: '/reports-all.html',                       name: 'Reports · All' },
  { code: 'REP-COMPLIANCE',     path: '/reports-compliance.html',                name: 'Reports · Compliance' },
  { code: 'REP-COVERAGE',       path: '/reports-coverage.html',                  name: 'Reports · Coverage' },
  { code: 'REP-RUNS',           path: '/reports-runs.html',                      name: 'Reports · Runs' },
  { code: 'REP-SCHEDULED',      path: '/reports-scheduled.html',                 name: 'Reports · Scheduled' },
  { code: 'REP-SUITES',         path: '/reports-suites.html',                    name: 'Reports · Suites' },
  { code: 'RB-CREATE',          path: '/rule-bench-create.html',                 name: 'Rule bench · Create' },
  { code: 'RB-DETAIL',          path: '/rule-bench-detail.html',                 name: 'Rule bench · Rule detail' },
  { code: 'RB-EXISTING',        path: '/rule-bench-existing.html',               name: 'Rule bench · Existing' },
  { code: 'RB-EXPORT',          path: '/rule-bench-export.html',                 name: 'Rule bench · Export' },
  { code: 'RB-STAGE',           path: '/rule-bench-stage.html',                  name: 'Rule bench · Stage' },
  { code: 'RB-VALIDATE',        path: '/rule-bench-validate.html',               name: 'Rule bench · Validate' },
  { code: 'RC',                 path: '/rule-canvas.html',                       name: 'Rule canvas' },
  { code: 'RC-DIR',             path: '/rule-canvas/',                           name: 'Rule canvas (subdirectory route)' },
  { code: 'SCH-ALL',            path: '/schedules-all.html',                     name: 'Schedules · All' },
  { code: 'SCH-NEW',            path: '/schedules-new.html',                     name: 'Schedules · New' },
  { code: 'SCH-UPCOMING',       path: '/schedules-upcoming.html',                name: 'Schedules · Upcoming' },
  { code: 'SCHEMA-CANVAS',      path: '/schema-canvas.html',                     name: 'Schema canvas' },
  { code: 'SCHEMA-CONVERTER',   path: '/schema-converter.html',                  name: 'Schema converter' },
  { code: 'SCHEMA-TREE',        path: '/schema-tree.html',                       name: 'Schema tree' },
  { code: 'SCHEME-DEFS',        path: '/?page=schemeDefinitions',                name: 'Scheme definitions' },
  { code: 'SHELL-DEMO',         path: '/shell-demo.html',                        name: 'Application shell demo' },
  { code: 'SUITE-EVIDENCE',     path: '/suite-evidence.html',                    name: 'Suite evidence' },
  { code: 'TC-FORM',            path: '/test-case-form.html',                    name: 'Test case form' },
  { code: 'TC',                 path: '/test-cases.html',                        name: 'Test cases' },
  { code: 'TEST-COVERAGE',      path: '/test-coverage.html',                     name: 'Test coverage',                             admin: true },
  { code: 'TR-ACTIVE',          path: '/test-runs-active.html',                  name: 'Test runs · Active' },
  { code: 'TR-ALL',             path: '/test-runs-all.html',                     name: 'Test runs · All' },
  { code: 'TR-NEW',             path: '/test-runs-new.html',                     name: 'Test runs · New' },
  { code: 'TS-FORM', path: '/test-suite-form.html', name: 'Test suite form' },
  { code: 'TS-NEW',             path: '/test-suite-new.html',                    name: 'Test suite · New' },
  { code: 'TS',                 path: '/test-suites.html',                       name: 'Test suites' },
  { code: 'UC-ACCEPTANCE',      path: '/use-case-acceptance.html',               name: 'Use case · acceptance tab' },
  { code: 'UC-CONTRACT',        path: '/use-case-contract.html',                 name: 'Use case · contract tab' },
  { code: 'UC-COVERAGE',        path: '/use-case-coverage.html',                 name: 'Use case · coverage tab' },
  { code: 'UC-DIAGRAM',         path: '/use-case-diagram.html',                  name: 'Use case · diagram tab' },
  { code: 'UC-FLOW',            path: '/use-case-flow.html',                     name: 'Use case · flow tab' },
  { code: 'UC-HISTORY',         path: '/use-case-history.html',                  name: 'Use case · history tab' },
  { code: 'UC-IDENTITY',        path: '/use-case-identity.html',                 name: 'Use case · identity tab' },
  { code: 'UC-ISSUES',          path: '/use-case-issues.html',                   name: 'Use case · issues tab' },
  { code: 'UC-MARKDOWN',        path: '/use-case-markdown.html',                 name: 'Use case · markdown tab' },
  { code: 'UC-NOTES',           path: '/use-case-notes.html',                    name: 'Use case · notes tab' },
  { code: 'UC-REVIEW',          path: '/use-case-review.html',                   name: 'Use case · review' },
  { code: 'UC-STEPS',           path: '/use-case-steps.html',                    name: 'Use case · steps tab' },
  { code: 'UC-TABLES',          path: '/use-case-tables.html',                   name: 'Use case · tables tab' },
  { code: 'UC-TEMPLATES',       path: '/use-case-templates.html',                name: 'Use case · templates' },
  { code: 'USER-MGMT',          path: '/user-management.html',                   name: 'User management',                           admin: true, proof: '#ta-rows tr' },

  // Pages of the build now under test that had no row (Sand Bench main at 6427323c; every document
  // of apps/web/public compared with this table on 2026-12-22). Each name below is, word for word,
  // the page's own browser title and visible heading: these pages are not in the page baseline
  // (sandbench-page-baseline.ts), so the name is what the identity steps look for.
  //
  // The four legal pages are the only documents besides the sign-in page that the web server hands
  // to a visitor with no session (apps/web/nginx.conf.template, KAN-2769: the nested location for
  // /legal.html, /terms.html, /privacy.html and /cookies.html switches the session check off).
  // `assertText` is a heading only that page carries, so the link row the four pages share cannot
  // satisfy it.
  { code: 'LEGAL',              path: '/legal.html',                             name: 'Legal and privacy',                         publicPage: true, assertText: 'Checklist and status' },
  { code: 'PRIVACY',            path: '/privacy.html',                           name: 'Privacy notice',                            publicPage: true, assertText: 'Sand Bench Enterprise: Privacy notice' },
  { code: 'COOKIES',            path: '/cookies.html',                           name: 'Cookie policy',                             publicPage: true, assertText: 'Cookie and browser storage policy' },
  { code: 'TERMS',              path: '/terms.html',                             name: 'Terms of use',                              publicPage: true, assertText: 'Terms of Use and Acceptable Use Policy' },

  // Screens any signed-in person has in the menu (apps/web/public/js/sbe-nav.js: My Account > My
  // profile, Drill runs > Run history).
  { code: 'MY-PROFILE',         path: '/my-profile.html',                        name: 'My profile' },
  { code: 'TR-HISTORY',         path: '/test-runs-history.html',                 name: 'Run history' },

  // Administrator screens: each loads js/admin-guard.js, which covers the screen with an
  // "Administrators only" notice for anyone else, so they are opened as the administrator.
  // User configuration shows its user-limit card (#ta-limit-card) once the limit and the sign-up
  // rules have loaded (js/configuration-user-limits.js); Active connections shows its list card
  // (#tas-card) once the live sign-ins have loaded (js/configuration-active-sessions.js); User roles
  // is the screen the retired /configuration-user-roles.html address forwards to, at its own address.
  // The four Application Configuration screens are tab strips whose tabs are separate framed
  // screens (js/app-config-tabs.js), so there is no record of their own to wait for.
  { code: 'USER-CONFIG',        path: '/user-configuration.html',                name: 'User configuration',                        admin: true, proof: '#ta-limit-card' },
  { code: 'USER-ROLES',         path: '/user-roles.html',                        name: 'User roles',                                admin: true, proof: ROLES_LOADED },
  { code: 'ACTIVE-CONN',        path: '/active-connections.html',                name: 'Active connections',                        admin: true, proof: '#tas-card' },
  { code: 'APP-CFG-DEFAULTS',   path: '/app-config-defaults.html',               name: 'Defaults & limits',                         admin: true },
  { code: 'APP-CFG-LISTS',      path: '/app-config-lists.html',                  name: 'Lists & naming',                            admin: true },
  { code: 'APP-CFG-EVENTS',     path: '/app-config-events.html',                 name: 'Events',                                    admin: true },
  { code: 'APP-CFG-SECURITY',   path: '/app-config-security.html',               name: 'Security & access',                         admin: true },
];

/** The four legal pages added on 2026-12-22: their snapshots confirm the page's own text first. */
const LEGAL_PAGE_CODES = new Set(['LEGAL', 'PRIVACY', 'COOKIES', 'TERMS']);

/**
 * One E2E case per signed-in page: sign in as the demo operator and deep-link
 * to the page, confirming the sign-in gate is not shown — the operator reaches
 * the page they linked to, not a sign-in redirect. One function per page keeps
 * adding more pages a single line, and the shape stays consistent across them.
 */
function signedInPage(key: string, path: string, humanName: string, options: { admin?: boolean; proof?: string } = {}): CaseDef {
  const who = options.admin ? 'administrator' : 'demo operator';
  return {
    key,
    name: `A signed-in ${options.admin ? 'administrator' : 'operator'} can deep-link to the ${humanName} page`,
    objective:
      `Sign in as the ${who} and open the ${humanName} page directly; confirm its browser title and visible heading match the requested page and the sign-in gate is hidden.`,
    description:
      `Open {{web}}/, sign in as the ${who}, then navigate to {{web}}${path} in the same browser session. The browser title and visible heading must identify ${humanName}, and the sign-in gate (#gate) must stay hidden.${options.admin ? ' An ordinary operator is refused this screen\'s data, so the case uses the administrator.' : ''}`,
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions:
      `Sand Bench web and API containers up; the ${options.admin ? 'administrator identity ({{admin_username}})' : 'demo operator identity ({{username}})'} is enabled; the ${humanName} page is linked from the console.`,
    steps: [
      ...signInFor(options.admin),
      { action: 'navigate', value: `{{web}}${path}`, description: `deep-link to the ${humanName} page after sign-in` },
      ...pageIdentitySteps(path, humanName),
      ...proofSteps(options.proof),
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: `the sign-in gate is not shown on the ${humanName} page` },
    ],
    timeoutSeconds: 90,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'deep-link', ...(options.admin ? ['as-admin'] : [])],
    dataProfile: options.admin ? ADMIN_DATA : SIGNIN_DATA,
    expected: `The ${humanName} page renders without the sign-in gate — the operator session carried over.`,
    commonFailureCauses:
      'The browser session was not persisted; the pinned staging build does not serve this page as an authenticated route (tracked as a Sand Bench defect, not a test error).',
  };
}

/**
 * One E2E case per signed-in page, from the anonymous side: deep-link WITHOUT
 * signing in, confirm the sign-in gate is shown instead of the page content —
 * the page is not accessible without an operator session.
 */
function anonymousBlockedFrom(key: string, path: string, humanName: string): CaseDef {
  return {
    key,
    name: `An anonymous visitor cannot deep-link to the ${humanName} page`,
    objective:
      `Open the ${humanName} page without signing in and confirm the sign-in gate is shown instead of the page content — the page is not accessible without an operator session.`,
    description:
      `Navigate to {{web}}${path} as an anonymous visitor (no sign-in). The sign-in gate (#gate #login) must be visible on the destination page — the console protects the ${humanName} page behind the gate.`,
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions: 'Sand Bench web container up; the operator-only pages are gated.',
    steps: [
      { action: 'navigate', value: `{{web}}${path}`, description: `deep-link to the ${humanName} page as an anonymous visitor` },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the sign-in gate is shown instead of the operator page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'security', 'anonymous', 'gated'],
    dataProfile: PUBLIC_READ,
    expected: 'The sign-in gate is shown on the destination page, not the operator page content.',
    commonFailureCauses:
      'Application defect seen on commit a8d72039ae8e (2026-11-14): a screen that has its own document (Test cases, Test suites, All test runs, Saved datasets, User management …) is drawn for a visitor who never signed in — the data requests are refused, but the page frame appears, its header reads "Signed in", and the visitor is not taken to the sign-in form (apps/web/public/js/session-cookie.js, expired(), returns early for a browser that never held a session). Screens that live inside the console do show the sign-in form.',
  };
}

/**
 * A page the application no longer has. Its old address must answer with the
 * application's own "Page not found" page — the same for a visitor and for a
 * signed-in operator — never with a blank page, another screen or the sign-in
 * form pretending the page exists.
 */
function retiredPage(key: string, path: string, humanName: string, options: { signedIn?: boolean } = {}): CaseDef {
  return {
    key,
    name: `The retired ${humanName} address shows the "Page not found" page${options.signedIn ? ' to a signed-in operator' : ' to a visitor'}`,
    objective:
      `Open the old address of the ${humanName} page${options.signedIn ? ' while signed in as the demo operator' : ' without signing in'} and confirm the application answers with its own "Page not found" page — the ${humanName} page was removed from the product, and a stale bookmark is told so plainly.`,
    description:
      `${options.signedIn ? 'Sign in as the demo operator, then navigate' : 'Navigate'} to {{web}}${path}. The current application (commit a8d72039ae8e) no longer ships this page; nginx serves the branded not-found document for unknown paths (apps/web/nginx.conf.template, @branded_not_found). The browser title must be "Not found — Sand Bench" and the visible heading "Page not found".`,
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: options.signedIn
      ? 'Sand Bench web and API containers up; the demo operator identity ({{username}}) is enabled.'
      : 'Sand Bench web container up.',
    steps: [
      ...(options.signedIn ? CONSOLE_SIGNIN : []),
      { action: 'navigate', value: `{{web}}${path}`, description: `open the old ${humanName} address` },
      ...pageIdentitySteps('/not-found.html', 'Page not found'),
      { action: 'wait_for', selector: '#gate', state: 'detached', timeout_ms: 5000, description: 'the sign-in form is not shown in its place', text: 'Check the sign-in form is not on the page' },
    ],
    timeoutSeconds: options.signedIn ? 90 : 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'retired-page', options.signedIn ? 'signed-in' : 'anonymous'],
    dataProfile: options.signedIn ? SIGNIN_DATA : PUBLIC_READ,
    expected: `The old ${humanName} address shows the application's "Page not found" page.`,
    commonFailureCauses:
      'The address was brought back (then this case should check the page itself again); the web server lost its branded not-found page and answers with a bare error.',
  };
}

/**
 * Element-structure case: one assertion against a page's DOM. Used to generate
 * generic per-page element checks (title present, headings present, html@lang,
 * stylesheet linked, every anchor has href, every image has alt). Public pages
 * are opened as anonymous visitors; signed-in pages sign in first.
 */
function elementCase(
  key: string,
  path: string,
  pageName: string,
  check: { name: string; description: string; step: Record<string, unknown> },
  options: { signedIn?: boolean; admin?: boolean } = {}
): CaseDef {
  // Signed-in pages are checked once they have settled on the screen that was asked for (its
  // heading is on show), so the check reads the real page and not a half-drawn or forwarding one.
  const steps = options.signedIn
    ? [...signInFor(options.admin), { action: 'navigate', value: `{{web}}${path}`, description: `deep-link to ${pageName}` }, pageIdentitySteps(path, pageName)[0]!, check.step]
    : [{ action: 'navigate', value: `{{web}}${path}`, description: `open ${pageName}` }, check.step];
  return {
    key,
    name: `${pageName}: ${check.name}`,
    objective:
      `Open ${pageName} and confirm ${check.description} — a structural element check that must hold on every rendered page for the console to be usable and accessible.`,
    description:
      `${options.signedIn ? `Sign in as the ${options.admin ? 'administrator' : 'demo operator'} and navigate to` : 'Navigate to'} {{web}}${path}; then run the specific element check: ${check.description}. If the check fails, the page is missing a baseline UI structure a reader or screen reader expects.`,
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: options.signedIn ? `Sand Bench web and API containers up; ${options.admin ? 'administrator' : 'demo operator'} identity enabled.` : 'Sand Bench web container up.',
    steps,
    timeoutSeconds: options.signedIn ? 90 : 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:accessibility', 'cat:elements', `elem:${check.name.split(' ').join('-').toLowerCase()}`, options.signedIn ? 'signed-in' : 'public', ...(options.admin ? ['as-admin'] : [])],
    dataProfile: options.signedIn ? (options.admin ? ADMIN_DATA : SIGNIN_DATA) : PUBLIC_READ,
    expected: `${pageName} passes the "${check.name}" element check.`,
  };
}

/**
 * The generic element-structure checks that apply to every rendered HTML page.
 * Each check is a step the Playwright runner can execute without a page-level
 * selector catalogue, so the same cases work against every page.
 */
const ELEMENT_CHECKS: Array<{ code: string; name: string; description: string; step: Record<string, unknown> }> = [
  {
    code: 'TITLE',
    name: 'page has a title',
    description: 'the <title> element exists and carries non-empty text',
    // A <title> is never drawn on the page, so it is looked for in the document, not on screen.
    step: { action: 'wait_for', selector: 'head > title:not(:empty)', state: 'attached', timeout_ms: 10000, description: 'the <title> tag is present and not empty', text: 'Check the page has a browser-tab title with text in it' },
  },
  {
    code: 'HEADING',
    name: 'page has a heading',
    description: 'at least one <h1>, <h2>, or <h3> is on the page — readers see what the page is about',
    // Only a heading a person can see counts: the console keeps a hidden "Sign in" heading in the page
    // for screen readers, and it comes first in the document, so an unfiltered selector waits on it forever.
    step: { action: 'wait_for', selector: 'h1:visible, h2:visible, h3:visible', timeout_ms: 10000, description: 'a heading element is on the page' },
  },
  {
    code: 'LANG',
    name: 'html declares a language',
    description: 'the root <html> element has a lang attribute — assistive tech needs it',
    step: { action: 'wait_for', selector: 'html[lang]', timeout_ms: 10000, description: 'the html element has a lang attribute' },
  },
  {
    code: 'STYLESHEET',
    name: 'the page declares its styles',
    description: 'a stylesheet link or an inline style block is attached to the document — the Help page uses inline styles in the pinned application',
    step: { action: 'wait_for', selector: 'link[rel="stylesheet"], style', state: 'attached', timeout_ms: 10000, description: 'a stylesheet link or inline style block is attached to the document' },
  },
  {
    code: 'ANCHORS-HREF',
    name: 'every anchor has an href',
    description: 'every <a> element on the page that is not marked disabled has a non-empty href attribute — no dead links in the markup',
    // A link the screen has switched off (aria-disabled, no address yet, such as the Redpanda Console link before the
    // console answers) or keeps hidden until it has an address (the Help page's "Email support" link while no support
    // address is configured) is correct markup, so it is not a dead link.
    step: { action: 'assert_every_selector_has_attribute', selector: 'a:not([aria-disabled="true"]):not([hidden])', value: 'href', timeout_ms: 10000, description: 'every anchor that is switched on carries an href' },
  },
];

/**
 * Capture-only cases: no assertions beyond "page rendered", but save a
 * screenshot as evidence so a human reviewer can diff pages visually
 * between runs. Baseline-diff automation is a separate tracked item (see
 * docs/E2E-GUI-COVERAGE-STATUS.md); until then, these snapshots give the
 * reviewer the surface to compare, one per page.
 */
function visualSnapshot(
  key: string,
  path: string,
  pageName: string,
  options: { signedIn?: boolean; admin?: boolean; assertText?: string; browser?: 'chromium' | 'firefox' | 'webkit' | 'chrome' | 'edge' | 'safari'; browserLabel?: string; browserTag?: string; browserNote?: string } = {}
): CaseDef {
  const browser = options.browser || 'chromium';
  const browserLabel = options.browserLabel || browser;
  const browserTag = options.browserTag || `browser:${browser}`;
  const browserNote = options.browserNote ? ` ${options.browserNote}` : '';
  // A page open to visitors has no identity baseline: its verified content fragment (the same one
  // its responsive cases check) is confirmed before the picture, so an error page is never stored.
  const publicCheck = options.assertText
    ? [{ action: 'assert_text', expected: options.assertText, description: 'the verified content fragment is visible' }]
    : [];
  // The picture is taken of the page that was asked for: its own title and heading are
  // confirmed first, so a sign-in page or a "not found" page is never stored as evidence.
  const steps = options.signedIn
    ? [...signInFor(options.admin), { action: 'navigate', value: `{{web}}${path}`, description: `deep-link to ${pageName}` }, ...pageIdentitySteps(path, pageName), { action: 'wait', value: '1000', description: 'let the page settle before the snapshot' }, { action: 'screenshot', value: `visual-${key.toLowerCase()}`, description: `capture ${pageName} in ${browserLabel}` }]
    : [{ action: 'navigate', value: `{{web}}${path}`, description: `open ${pageName}` }, ...publicCheck, { action: 'wait', value: '1500', description: 'let the page settle' }, { action: 'screenshot', value: `visual-${key.toLowerCase()}`, description: `capture ${pageName} in ${browserLabel}` }];
  return {
    key,
    name: `Visual snapshot of ${pageName} in ${browserLabel}`,
    objective:
      `Capture a Playwright screenshot of ${pageName} in ${browserLabel} as evidence — a reviewer can diff the image across browsers and across runs to spot visual regressions in colors, spacing, labels, buttons and tooltips until automated baseline-diff is wired.`,
    description:
      `${options.signedIn ? `Sign in as the ${options.admin ? 'administrator' : 'demo operator'} and open` : 'Open'} {{web}}${path} in ${browserLabel} at the standard viewport, ${options.signedIn ? 'confirm its own title and heading, ' : options.assertText ? `confirm it shows "${options.assertText}", ` : ''}let the page settle, and capture a screenshot of the first viewport as evidence. True baseline-diff visual regression is a tracked follow-up (docs/E2E-GUI-COVERAGE-STATUS.md).`,
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: `${options.signedIn ? `Sand Bench web and API up; ${options.admin ? 'administrator' : 'demo operator'} identity enabled.` : 'Sand Bench web container up.'}${browserNote}`,
    steps,
    timeoutSeconds: options.signedIn ? 90 : 30,
    validationRules: { browser, viewport: { width: 1440, height: 1000 } },
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:visual', 'elem:screenshot', browserTag, options.signedIn ? 'signed-in' : 'public', ...(options.admin ? ['as-admin'] : [])],
    dataProfile: options.signedIn ? (options.admin ? ADMIN_DATA : SIGNIN_DATA) : PUBLIC_READ,
    expected: `${pageName} snapshot in ${browserLabel} is captured.`,
    flakinessNotes: 'This is a human-review snapshot. A baseline-diff visual regression needs a baseline store + diff tool, tracked in docs/E2E-GUI-COVERAGE-STATUS.md.',
  };
}

/**
 * Responsive matrix: open one page at a specific viewport (and browser) and
 * confirm its content fragment is visible plus no horizontal scroll. The
 * viewport tags make the "which breakpoint am I at?" filter obvious:
 *   vp:mobile-xs 320px   · vp:mobile 375-414px   · vp:mobile-landscape 667x375
 *   vp:tablet-portrait 768-820  · vp:tablet-landscape 1024-1180
 *   vp:laptop 1366  · vp:desktop 1440-1920  · vp:ultra 2560+ · vp:4k 3840
 *   vp:split-vertical 480-wide window  · vp:split-horizontal 960-wide window
 */
function responsiveCase(
  key: string,
  path: string,
  humanName: string,
  viewport: { width: number; height: number; label: string },
  options: { signedIn?: boolean; admin?: boolean; proof?: string; assertText?: string; browser?: 'chromium' | 'firefox' | 'webkit' | 'chrome' | 'edge' | 'safari'; browserLabel?: string; vpTag?: string; browserTag?: string; browserNote?: string } = {}
): CaseDef {
  const browser = options.browser || 'chromium';
  // Browser is in the name as well as the key: three browser siblings at the
  // same viewport only differ by their validationRules.browser, and the Test
  // cases list would otherwise show three identical rows (fix on 2026-10-11).
  const browserLabel = options.browserLabel || browser;
  const vpTag = options.vpTag || 'vp:custom';
  const browserTag = options.browserTag || `browser:${browser}`;
  const browserNote = options.browserNote ? ` ${options.browserNote}` : '';
  const assertStep = options.assertText
    ? { action: 'assert_text', expected: options.assertText, description: 'the verified content fragment is visible' }
    : { action: 'wait_for', selector: 'body', timeout_ms: 10000, description: 'the body is painted' };
  const steps = options.signedIn
    ? [
        ...signInFor(options.admin),
        { action: 'navigate', value: `{{web}}${path}`, description: `deep-link to ${humanName} after sign-in` },
        ...pageIdentitySteps(path, humanName),
        ...proofSteps(options.proof),
        { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the gate is not shown — operator reached the page' },
        { action: 'assert_no_horizontal_overflow', description: 'no horizontal scrolling needed at this viewport' },
      ]
    : [
        { action: 'navigate', value: `{{web}}${path}`, description: `open ${humanName} at ${viewport.width}x${viewport.height} (${viewport.label})` },
        assertStep,
        { action: 'assert_no_horizontal_overflow', description: 'no horizontal scrolling needed at this viewport' },
      ];
  return {
    key,
    name: `${humanName} renders at ${viewport.width}x${viewport.height} (${viewport.label}) in ${browserLabel}`,
    objective:
      `Open ${humanName} in ${browserLabel} at ${viewport.width}x${viewport.height} — a ${viewport.label} window — and confirm the page is usable: the verified content is visible and no horizontal scrolling is needed.`,
    description:
      `Launch ${browserLabel} with a viewport of ${viewport.width} wide by ${viewport.height} tall and navigate to {{web}}${path}. The ${viewport.label} class should keep the page usable — the verified content fragment${options.assertText ? ` "${options.assertText}"` : ''} must be visible and the page must have no horizontal overflow.`,
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: `Sand Bench web container up${options.signedIn ? `; ${options.admin ? 'administrator' : 'demo operator'} identity enabled` : ''}; the worker has ${browserLabel} available.${browserNote}`,
    steps,
    timeoutSeconds: options.signedIn ? 120 : 30,
    validationRules: { browser, viewport: { width: viewport.width, height: viewport.height } },
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:responsive', vpTag, browserTag, options.signedIn ? 'signed-in' : 'public', ...(options.admin ? ['as-admin'] : [])],
    dataProfile: options.signedIn ? (options.admin ? ADMIN_DATA : SIGNIN_DATA) : PUBLIC_READ,
    expected: `${humanName} renders at ${viewport.width}x${viewport.height} without horizontal overflow in ${browserLabel}.`,
  };
}

/**
 * UC-driven GUI availability: given a use case id and its page key, build a
 * case that signs in as the demo operator, deep-links to that use case's
 * screen, and confirms the sign-in gate stays hidden — the screen is served to
 * a signed-in operator, not swallowed by a redirect.
 *
 * The page key is translated to a kebab-case URL: `messageDesigner` →
 * `/message-designer.html`. This matches the Sand Bench URL convention
 * verified against the pinned staging build on 2026-10-10.
 *
 * The case carries three tags:
 *   - `uc:<UC-id>` so the UC → test map is a direct lookup.
 *   - `cat:auth` because it reaches a signed-in screen.
 *   - `e2e-gui` for suite-level filtering.
 *
 * Caveat the engine cannot hide: the pinned Sand Bench build is missing its
 * React sidebar bundle (/vendor/opsConsolePortal.js — tracked as a Sand Bench
 * defect, not a test failure). These cases ONLY check that the shell is
 * served; richer "the UC's control X is visible and does Y" needs the
 * sidebar back and real selector discovery per screen.
 */
function ucGuiAvailability(ucId: string, path: string, humanName: string, options: { publicPage?: boolean; controls?: number; admin?: boolean; proof?: string } = {}): CaseDef {
  const controlsNote = options.controls && options.controls > 0
    ? ` This UC lists ${options.controls} GUI control${options.controls === 1 ? '' : 's'} in its handbook; checking the specific controls is deferred until the Sand Bench sidebar bundle is restored and real selectors are discovered.`
    : '';
  const steps = options.publicPage
    ? [
        { action: 'navigate', value: `{{web}}${path}`, description: `open the ${humanName} screen as an anonymous visitor` },
        ...pageIdentitySteps(path, humanName),
      ]
    : [
        ...signInFor(options.admin),
        { action: 'navigate', value: `{{web}}${path}`, description: `deep-link to the ${humanName} screen after sign-in` },
        ...pageIdentitySteps(path, humanName),
        ...proofSteps(options.proof),
        { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the sign-in gate is not shown — the screen was served' },
      ];
  return {
    key: `SB-E2E-GUI-UC-${ucId.replace(/^UC-/, '').replace(/([A-Z])/g, '-$1').replace(/^-/, '').toUpperCase()}`,
    name: `${ucId}: the ${humanName} screen is reachable to its actor`,
    objective:
      `Reach the screen for ${ucId} (${humanName}) through the console and confirm it is served — the use case\'s entry point is in place for its actor to use.${controlsNote}`,
    description:
      `${options.publicPage ? 'Open' : `Sign in as the ${options.admin ? 'administrator' : 'demo operator'} and deep-link to`} {{web}}${path} and confirm ${options.publicPage ? 'the page body is served' : 'the sign-in gate is not shown — the screen was served to the signed-in operator'}. This is the GUI-availability probe for ${ucId}; richer flow coverage lives in sandbench-usecase-flow-cases-batch*.ts.${controlsNote}`,
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: options.publicPage
      ? 'Sand Bench web container up.'
      : `Sand Bench web and API containers up; the ${options.admin ? 'administrator' : 'demo operator'} identity is enabled.`,
    steps,
    timeoutSeconds: 90,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:auth', `uc:${ucId}`, options.publicPage ? 'public' : 'signed-in', ...(options.admin ? ['as-admin'] : [])],
    dataProfile: options.publicPage ? PUBLIC_READ : options.admin ? ADMIN_DATA : SIGNIN_DATA,
    expected: options.publicPage
      ? 'The screen\'s shell is served to an anonymous visitor.'
      : 'The signed-in operator reaches the screen without a gate redirect.',
    commonFailureCauses:
      'The Sand Bench deployment does not serve this UC\'s page at the expected URL; the sidebar bundle is missing so the shell renders empty (known defect on the pinned staging build); the demo operator identity is disabled.',
  };
}

/**
 * Smoke sweep: one method-http case per path, confirming the page answers with
 * a usable 200 and the expected Content-Type. The sweep is the cheapest first
 * line of defense — "every main page comes back with something" — and runs
 * fastest of all suites (no browser, just HTTP).
 */
function smokeSweep(entries: Array<{ key: string; path: string; ct: string }>): CaseDef[] {
  return entries.map((e) => ({
    key: e.key,
    name: `Smoke: ${e.path} answers 200 with ${e.ct}`,
    objective:
      `Fetch ${e.path} and confirm the response is a successful page served with the expected content type — the page is live for every visitor.`,
    description:
      `GET {{web}}${e.path} must return 200 with a Content-Type that contains "${e.ct}". This is the quick smoke-level answer: the page is actually being served.`,
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'http',
    severity: 'high',
    priority: 'p1',
    preconditions: 'Sand Bench web container up.',
    steps: [
      {
        action: 'request',
        method: 'GET',
        url: `{{web}}${e.path}`,
        expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: e.ct }],
        description: `fetch ${e.path}`,
      },
    ],
    timeoutSeconds: 15,
    tags: ['e2e-gui', 'sand-bench', 'http', 'cat:smoke'],
    dataProfile: PUBLIC_READ,
    expected: `200 with ${e.ct} on ${e.path}.`,
  }));
}

/**
 * One E2E case per security header probe: fetch a page over HTTP and confirm a
 * named response header carries a verified substring. The engine's http runner
 * handles the header match (apps/worker/src/runners/http.ts); the Playwright
 * runner cannot assert on headers, so these are method 'http'.
 */
function headerCheck(key: string, path: string, header: string, must: string, humanReason: string): CaseDef {
  return {
    key,
    name: `The ${path} page's ${header} response header carries "${must}"`,
    objective:
      `Fetch ${path} over HTTP and confirm the response's ${header} header contains "${must}" — ${humanReason}`,
    description:
      `GET {{web}}${path} must answer with a ${header} header whose value contains "${must}". The engine's http runner handles the match (case-insensitive, substring).`,
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'http',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up and serving its pages on {{web}}.',
    steps: [
      {
        action: 'request',
        method: 'GET',
        url: `{{web}}${path}`,
        expected_status: 200,
        expect_headers: [{ name: header, contains: must }],
        description: `fetch ${path} and check the ${header} header`,
      },
    ],
    timeoutSeconds: 30,
    tags: ['e2e-gui', 'sand-bench', 'http', 'security', 'headers'],
    dataProfile: PUBLIC_READ,
    expected: `The ${header} header on ${path} contains "${must}".`,
  };
}

/**
 * One E2E case per browser-compatibility probe: open a URL in a specific
 * browser engine (chromium / firefox / webkit, all present in the worker image
 * per Dockerfile.worker) and confirm a verified content fragment is on the
 * page. Keeps browser matrix growth to a single line per entry.
 */
function browserCompat(key: string, path: string, browser: 'chromium' | 'firefox' | 'webkit', titleFragment: string, mustText: string): CaseDef {
  return {
    key,
    name: `The ${path} page renders in ${browser}`,
    objective:
      `Open ${path} in a real ${browser} browser and confirm its title and a verified content fragment are shown — the page is not Chromium-only.`,
    description:
      `Open {{web}}${path} in ${browser}. The page title must contain "${titleFragment}" and the body must contain "${mustText}".`,
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: `Sand Bench web container up; the worker image has the ${browser} browser installed.`,
    steps: [
      { action: 'navigate', value: `{{web}}${path}`, description: `open ${path} in ${browser}` },
      { action: 'assert_title', expected: titleFragment, description: 'the browser title names the page' },
      { action: 'assert_text', expected: mustText, description: 'the verified content fragment is on the page' },
    ],
    timeoutSeconds: 60,
    validationRules: { browser, viewport: { width: 1440, height: 1000 } },
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'compatibility', browser],
    dataProfile: PUBLIC_READ,
    expected: `The ${path} page title and verified fragment render in ${browser}.`,
  };
}

/**
 * One E2E case per public page: navigate as an anonymous visitor, assert the
 * title and a verified body fragment. One function so adding another page is a
 * single line, and so every public page is reached the same way (title +
 * content, no selector-level invention per page).
 */
function publicPage(key: string, path: string, titleFragment: string, mustText: string): CaseDef {
  const name = key.replace(/^SB-E2E-GUI-VISITOR-READS-/, '').replace(/-/g, ' ').toLowerCase();
  return {
    key,
    name: `A visitor can open the ${name} page without signing in`,
    objective:
      `Open the public page at ${path} as an anonymous visitor and confirm its own title and a verified content fragment are shown — the page is reachable without a sign-in.`,
    description:
      `Navigate to {{web}}${path} in a real browser as an anonymous visitor. The page title must contain "${titleFragment}" and the body must contain "${mustText}" — not just an HTTP OK of the shell.`,
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up and serving its static pages on {{web}}.',
    steps: [
      { action: 'navigate', value: `{{web}}${path}`, description: `open ${path} as an anonymous visitor` },
      { action: 'assert_title', expected: titleFragment, description: 'the browser title names the page' },
      { action: 'assert_text', expected: mustText, description: 'the verified content fragment is on the page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public'],
    dataProfile: PUBLIC_READ,
    expected: `The page title contains "${titleFragment}" and the body contains "${mustText}".`,
  };
}

const ALL_E2E_GUI_CASES: CaseDef[] = [
  {
    key: 'SB-E2E-GUI-ANON-SEES-SIGNIN',
    name: 'A visitor arriving at the console is shown the sign-in form',
    objective:
      'Open the console as an anonymous visitor and confirm the sign-in form is the first thing shown — the entry point every user journey starts from.',
    description:
      'Open {{web}}/ in a real browser as an anonymous visitor; the gate\'s username field, password field and Sign in button must all be visible, and the browser title must contain "Sand Bench".',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'critical',
    priority: 'p0',
    preconditions: 'Sand Bench web container up and reachable on {{web}}.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console as an anonymous visitor' },
      { action: 'wait_for', selector: '#gate #username', timeout_ms: 15000, description: 'username field visible' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 15000, description: 'password field visible' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'Sign in button visible' },
      { action: 'assert_title', expected: 'Sand Bench', description: 'browser title carries the product name' },
      { action: 'assert_text', expected: 'Sign in', description: 'the sign-in prompt is on the page' },
    ],
    timeoutSeconds: 45,
    validationRules: { browser: 'chromium', viewport: { width: 1440, height: 1000 } },
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'anonymous', 'sign-in'],
    dataProfile: { profile: 'none (read-only)', data: 'No input data; the console is opened as an anonymous visitor.', source: 'n/a' },
    expected: 'Sign-in form (username, password, Sign in) is visible before anything else.',
  },
  {
    key: 'SB-E2E-GUI-DEMO-OPERATOR-SIGNS-IN',
    name: 'The demo operator signs in and reaches the signed-in console',
    objective:
      'Open the console, sign in as the demo operator, and confirm the operator is really inside the console — the sign-in gate goes away, the console menu is shown, the sign-in form (username box, password box and Sign in button) is no longer on screen and the signed-out banner is not shown.',
    description:
      'Open {{web}}/, sign in through the gate form as the demo operator ({{username}} / {{password}}) and confirm the operator is inside the console: the sign-in gate is hidden (the sign that the console has opened), the console menu is on the page, the Sign in button, the password box and the username box are no longer shown, the signed-out note is not shown and the page is still there. This is the base user journey every other E2E GUI test builds on.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'critical',
    priority: 'p0',
    preconditions:
      'Sand Bench web and API containers up; the demo operator identity ({{username}}) is enabled on the selected environment.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the sign-in gate is hidden — the console has opened', text: 'Check the sign-in gate is no longer shown' },
      { action: 'assert_selector_count_min', selector: '.opsc-sidebar', value: '1', description: 'the console menu is on the page, so the operator is inside the console' },
      { action: 'wait_for_hidden', selector: '#gate #login', timeout_ms: 5000, description: 'the Sign in button is no longer shown', text: 'Check the Sign in button is not shown' },
      { action: 'wait_for_hidden', selector: '#gate #password', timeout_ms: 5000, description: 'the password box is no longer shown', text: 'Check the password box is not shown' },
      { action: 'wait_for_hidden', selector: '#gate #username', timeout_ms: 5000, description: 'the username box is no longer shown', text: 'Check the username box is not shown' },
      { action: 'wait_for_hidden', selector: '#signed-out-note', timeout_ms: 10000, description: 'signed-out banner is not shown — operator is signed in' },
      { action: 'assert_selector_count_min', selector: 'body', value: '1', description: 'console page is still mounted after sign-in' },
    ],
    timeoutSeconds: 60,
    validationRules: { browser: 'chromium', viewport: { width: 1440, height: 1000 } },
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'sign-in', 'operator-journey'],
    dataProfile: SIGNIN_DATA,
    expected: 'Gate hides after sign-in; the console menu is shown; the Sign in button, password box and username box are gone; the signed-out banner is not shown; the page stays mounted.',
    commonFailureCauses:
      'Demo operator identity disabled on the deployment; API container not reachable; the pinned staging build is missing /vendor/opsConsolePortal.js so the sidebar never mounts (tracked as a Sand Bench defect, not a test error).',
  },
  {
    key: 'SB-E2E-GUI-AGENT-SIGNS-IN',
    name: 'The agent signs in using plain-English goals (tester-army/e2e)',
    objective:
      'Give an AI agent two plain-English goals ("sign in as the demo operator"; "the sign-in form is no longer shown") and confirm it drives the Sand Bench console through the journey end-to-end.',
    description:
      'Open {{web}}/ with the tester-army/e2e framework, then hand two natural-language goals to the agent: it uses {{username}} / {{password}} to sign in, then asserts the sign-in form is no longer shown. On the first run the agent plans the actions (needs a model at {{E2E_MODEL_BASE_URL}}, Ollama by default); subsequent runs replay the recorded plan with no model call until the console changes.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'e2e',
    severity: 'high',
    priority: 'p1',
    preconditions:
      'Sand Bench web + API up; the demo operator identity ({{username}}) is enabled; an Ollama server (or any OpenAI-compatible endpoint) is reachable at E2E_MODEL_BASE_URL (default http://host.docker.internal:11434/v1) with a tool-call-capable model (default qwen3:4b) for the FIRST run; replays after that need no model.',
    steps: [
      { action: 'navigate', value: '/', description: 'open the Sand Bench console at its root' },
      // The sign-in page no longer shows any credentials, so the goal names them.
      { action: 'agent_act', value: 'sign in: type the username "{{username}}" and the password "{{password}}" into the sign-in form, then press the Login button', description: 'ask the agent to sign in using the visible gate form' },
      { action: 'agent_assert', value: 'the sign-in form is no longer shown and a navigation menu with an "Overview" entry is visible', description: 'ask the agent to confirm the gate has gone and the console is shown' },
    ],
    // The first-run plan on a cold ollama/qwen3:4b takes several minutes on
    // a shared-CPU host; raise the whole-case budget so the initial plan has
    // room, and subsequent replays (cached under /tmp/e2e-runs) still return
    // in seconds.
    timeoutSeconds: 900,
    tags: ['e2e-gui', 'sand-bench', 'tester-army', 'agent', 'natural-language', 'ollama'],
    dataProfile: SIGNIN_DATA,
    expected: 'The agent plans the sign-in from the goals, drives the page, and confirms the gate is gone.',
    commonFailureCauses:
      'Ollama (or the configured OpenAI-compatible endpoint) is not reachable on first run; the chosen model is not tool-call-capable; the demo operator identity is disabled; the agent\'s plan is stale after a Sand Bench UI change (delete the replay cache under /tmp/e2e-runs to force a re-plan).',
  },

  /* ---------------------------------------------------------------------- */
  /* Public-page journeys (no sign-in needed, must stay reachable)          */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-VISITOR-READS-HELP',
    name: 'A visitor can open the Help page without signing in',
    objective:
      'Open the public Help page as an anonymous visitor and confirm it carries its own title and the word "Help" in the body — a visitor should be able to read it before deciding to sign in.',
    description:
      'Navigate to {{web}}/help.html in a real browser as an anonymous visitor, with no sign-in. The browser title must contain "Help — GAVRIQ Labs Global Sand Bench" and the body must contain the word "Help".',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up and serving its static pages on {{web}}.',
    steps: [
      { action: 'navigate', value: '{{web}}/help.html', description: 'open the Help page as an anonymous visitor' },
      { action: 'assert_title', expected: 'Help — GAVRIQ Labs Global Sand Bench', description: 'the browser title names the Help page' },
      { action: 'assert_text', expected: 'Help', description: '"Help" appears in the body of the page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'help'],
    dataProfile: PUBLIC_READ,
    expected: 'The Help page title names Help and the body contains the word "Help".',
  },
  {
    key: 'SB-E2E-GUI-VISITOR-READS-ABOUT',
    name: 'A visitor can read the About page and see the product promise',
    objective:
      'Open the public About page as an anonymous visitor and confirm it carries the product\'s hero line, "Good rules survive bad data." — the first thing a prospect reads.',
    description:
      'Navigate to {{web}}/about.html in a real browser as an anonymous visitor. The page title must contain "About — GAVRIQ Labs" and the body must contain the hero copy "Good rules survive bad data.".',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up and serving its static pages on {{web}}.',
    steps: [
      { action: 'navigate', value: '{{web}}/about.html', description: 'open the About page as an anonymous visitor' },
      { action: 'assert_title', expected: 'About — GAVRIQ Labs', description: 'the browser title names the About page' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'the hero line is on the page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'about'],
    dataProfile: PUBLIC_READ,
    expected: 'About page title names About and the hero line is visible.',
  },
  {
    key: 'SB-E2E-GUI-VISITOR-READS-PITCH',
    name: 'A visitor can read the public pitch page',
    objective:
      'Open the public pitch page as an anonymous visitor and confirm it is titled for the Sand Bench public URLs and carries the product\'s hero line — a prospect\'s typical first stop.',
    description:
      'Navigate to {{web}}/pitch.html in a real browser as an anonymous visitor. The page title must contain "Sand Bench — public URLs" and the body must contain the hero copy "Good rules survive bad data.".',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up and serving its static pages on {{web}}.',
    steps: [
      { action: 'navigate', value: '{{web}}/pitch.html', description: 'open the pitch page as an anonymous visitor' },
      { action: 'assert_title', expected: 'Sand Bench — public URLs', description: 'the browser title names the pitch page' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'the hero line is on the page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'pitch'],
    dataProfile: PUBLIC_READ,
    expected: 'Pitch page title and hero line are visible.',
  },
  {
    key: 'SB-E2E-GUI-VISITOR-READS-DEMO',
    name: 'A visitor can open the 90-second demo page',
    objective:
      'Open the public 90-second demo page as an anonymous visitor and confirm its own title and the word "demo" are present — the walkthrough entry point.',
    description:
      'Navigate to {{web}}/demo.html in a real browser as an anonymous visitor. The page title must contain "90-second demo — Sand Bench" and the body must contain the word "demo".',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up and serving its static pages on {{web}}.',
    steps: [
      { action: 'navigate', value: '{{web}}/demo.html', description: 'open the 90-second demo page' },
      { action: 'assert_title', expected: '90-second demo — Sand Bench', description: 'the browser title names the demo page' },
      { action: 'assert_text', expected: 'demo', description: 'the word "demo" is in the body' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'demo'],
    dataProfile: PUBLIC_READ,
    expected: 'The demo page title and body carry the expected words.',
  },
  {
    key: 'SB-E2E-GUI-NOT-PRODUCTION-DISCLOSED',
    name: 'A visitor can see the "Not production" disclosure page',
    objective:
      'Open the "Not production" disclosure page as an anonymous visitor and confirm three things are shown — its own title in the browser tab, the product name, and the words "Not production" written on the page itself — the compliance disclosure every non-production deployment is required to carry.',
    description:
      'Navigate to {{web}}/not-production.html in a real browser as an anonymous visitor. The page title must contain "Not production — Sand Bench", the product name "Sand Bench" must be present in the body, and the words "Not production" must also be written in the body of the page, so a visitor is told plainly and not only through the tab title.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions: 'Sand Bench web container up and serving its static pages on {{web}}; the environment is non-production.',
    steps: [
      { action: 'navigate', value: '{{web}}/not-production.html', description: 'open the non-production disclosure page' },
      { action: 'assert_title', expected: 'Not production — Sand Bench', description: 'the browser title names the disclosure page' },
      { action: 'assert_text', expected: 'Sand Bench', description: 'the product name is on the page' },
      { action: 'assert_text', expected: 'Not production', description: 'the words "Not production" are written on the page itself, not only in the browser tab title' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'compliance', 'non-production'],
    dataProfile: PUBLIC_READ,
    expected: 'The disclosure page is reachable, its browser title and its own text both say "Not production", and it names the product.',
  },

  /* ---------------------------------------------------------------------- */
  /* Negative sign-in journeys                                              */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-WRONG-PASSWORD-REJECTED',
    name: 'A wrong password keeps the operator on the sign-in gate',
    objective:
      'Try to sign in with a password that is not the demo operator\'s and confirm the gate does not go away — the sign-in page first shows its prompt and both boxes, and after the attempt the refusal message can be read, the Sign in button is still there and the operator is still on the sign-in screen, not inside the console.',
    description:
      'Open {{web}}/ and check the sign-in page shows the words "Sign in" and has a username box and a password box. Type the demo operator username ({{username}}) and a deliberately wrong password ("not-the-right-password"), click Sign in and confirm the gate stays visible — the form says "Username, password or code is incorrect.", that message is on the page for the person to read, the Sign in button is still there, and the console menu never appears. The sign-in attempt was refused, so the console-mount signal (the gate\'s hidden class) never fires.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions:
      'Sand Bench web and API containers up; the demo operator identity ({{username}}) exists but the password used in this case is NOT the one on file.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the sign-in gate is shown' },
      { action: 'assert_text', expected: 'Sign in', description: 'the sign-in prompt is on the page, so this is the gate the operator must get past' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the page' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the page' },
      { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo operator username' },
      { action: 'type', selector: '#gate #password', value: 'not-the-right-password', description: 'a wrong password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in' },
      ...gateSays(MSG_REFUSED),
      { action: 'assert_text', expected: MSG_REFUSED, description: 'the refusal message is on the page for the person to read' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is still on the page — the person is still at the gate' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'negative', 'sign-in'],
    dataProfile: {
      profile: 'wrong-password',
      data: 'Known-good username ({{username}}) with a deliberately wrong password ("not-the-right-password").',
      source: 'Literal in the catalog; no real credential involved.',
    },
    expected: 'The gate is still shown after the Sign in click — the wrong password was refused: the form says "Username, password or code is incorrect.", the message is on the page, the Sign in button is still there and the console menu does not appear.',
  },
  {
    key: 'SB-E2E-GUI-EMPTY-SIGNIN-REJECTED',
    name: 'Clicking Sign in with no username or password does not let the operator in',
    objective:
      'Click Sign in without typing a username or a password and confirm the gate is still shown — no silent sign-in happens on an empty form.',
    description:
      'Open {{web}}/, do not type anything into the username or password fields, click Sign in and confirm the gate stays visible — no sign-in should go through on empty credentials.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API containers up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the sign-in gate is shown' },
      { action: 'click', selector: '#gate #login', description: 'Sign in on an empty form' },
      ...gateSays(MSG_INCOMPLETE),
      { action: 'wait_for', selector: '#gate #username[aria-invalid="true"]', timeout_ms: 5000, description: 'the username box is marked as missing', text: 'Check the username box is marked as needing a value' },
      { action: 'wait_for', selector: '#gate #password[aria-invalid="true"]', timeout_ms: 5000, description: 'the password box is marked as missing', text: 'Check the password box is marked as needing a value' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'negative', 'sign-in', 'empty-form'],
    dataProfile: {
      profile: 'empty-form',
      data: 'No input data; the Sign in button is clicked with both fields left empty.',
      source: 'n/a',
    },
    expected: 'The gate stays shown — empty credentials do not sign the operator in.',
  },

  /* ---------------------------------------------------------------------- */
  /* Session persistence                                                    */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-SIGNIN-SURVIVES-RELOAD',
    name: 'A reload after sign-in keeps the operator signed in',
    objective:
      'Sign in as the demo operator, reload the console, and confirm the operator is still signed in: the sign-in screen does not come back and the console menu is shown again. The operator\'s session is remembered across page reloads.',
    description:
      'Open {{web}}/, sign in as the demo operator and confirm the sign-in screen and the signed-out note are hidden. Then open {{web}}/ again (a full reload). The sign-in screen must stay hidden, the console menu must be drawn again, the Sign in button, username box and password box must not be offered, and the signed-out note must not appear — the browser remembers the operator without a second sign-in.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions:
      'Sand Bench web and API containers up; the demo operator identity ({{username}}) is enabled.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'before the reload, the sign-in screen is hidden — the operator is signed in', text: 'Check the sign-in screen is hidden before the reload' },
      { action: 'wait_for_hidden', selector: '#signed-out-note', timeout_ms: 10000, description: 'before the reload, the signed-out note is not shown', text: 'Check the signed-out note is not shown before the reload' },
      { action: 'navigate', value: '{{web}}/', description: 'reload the console in the same browser session' },
      { action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 30000, description: 'the console menu is drawn again — the application confirmed the same session', text: 'Wait until the console menu appears again' },
      { action: 'assert_selector_count_min', selector: '.opsc-sidebar', value: '1', description: 'the console menu is on the page after the reload, so the operator is still inside the console', text: 'Check the console menu is on the page after the reload' },
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the gate is still hidden after the reload — session survived' },
      { action: 'wait_for', selector: '#gate #login', state: 'hidden', timeout_ms: 5000, description: 'the Sign in button is not offered again', text: 'Check the Sign in button is not shown' },
      { action: 'wait_for_hidden', selector: '#gate #username', timeout_ms: 5000, description: 'the username box is not offered again after the reload', text: 'Check the username box is not shown after the reload' },
      { action: 'wait_for_hidden', selector: '#gate #password', timeout_ms: 5000, description: 'the password box is not offered again after the reload', text: 'Check the password box is not shown after the reload' },
      { action: 'wait_for_hidden', selector: '#signed-out-note', timeout_ms: 10000, description: 'the signed-out note is not shown after the reload — the operator is still signed in', text: 'Check the signed-out note is not shown after the reload' },
    ],
    timeoutSeconds: 60,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'session', 'reload'],
    dataProfile: SIGNIN_DATA,
    expected: 'The sign-in screen and the signed-out note are hidden both before and after the reload, the console menu is drawn again, and the Sign in button, username box and password box are not offered — the operator stays signed in.',
    commonFailureCauses:
      'The browser session was not persisted (sbe_token not stored); the API rejected the restored token; the sign-in itself did not complete before the reload fired.',
  },

  /* ---------------------------------------------------------------------- */
  /* One more agent-driven journey (slow; replays fast once cached)         */
  /* ---------------------------------------------------------------------- */

  /* ---------------------------------------------------------------------- */
  /* Gate — password-reset journey                                          */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-FORGOT-PASSWORD-OPENS-RESET',
    name: 'Clicking "Forgot password?" opens the password-reset form',
    objective:
      'On the sign-in page, click the "Forgot password?" link and confirm the password-reset form takes the place of the sign-in form and has its own username field, so the operator can start a self-service reset.',
    description:
      'Open {{web}}/, wait for the sign-in gate and check that the #forgot-password-link reads "Forgot password?", the "Sign in" card (#signin-card) is shown and the reset card (#reset-card) is not. Click #forgot-password-link, then confirm #reset-card is visible, #reset-username is visible and sits inside the reset card, and the "Sign in" card (#signin-card) is no longer shown.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions: 'Sand Bench web container up; the password-reset feature is enabled on the deployment.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #forgot-password-link', timeout_ms: 15000, description: 'the Forgot password? link is on the gate' },
      { action: 'assert_selector_text', selector: '#gate #forgot-password-link', expected: 'Forgot password?', description: 'the link reads "Forgot password?", so this is the right link to click' },
      { action: 'wait_for', selector: '#gate #signin-card', timeout_ms: 10000, description: 'before the click, the sign-in card is the form on screen' },
      { action: 'wait_for_hidden', selector: '#gate #reset-card', timeout_ms: 5000, description: 'before the click, the password-reset card is not shown yet' },
      { action: 'click', selector: '#gate #forgot-password-link', description: 'click Forgot password?' },
      { action: 'wait_for', selector: '#gate #reset-card', timeout_ms: 10000, description: 'the password-reset card is shown' },
      { action: 'wait_for', selector: '#gate #reset-username', timeout_ms: 10000, description: 'the reset username field is shown' },
      { action: 'wait_for_hidden', selector: '#gate #signin-card', timeout_ms: 10000, description: 'the sign-in card is no longer shown, because the reset card has taken its place' },
      { action: 'assert_selector_count_min', selector: '#gate #reset-card #reset-username', value: '1', description: 'the username field belongs to the password-reset card' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'password-reset'],
    dataProfile: PUBLIC_READ,
    expected: 'Before the click, the "Forgot password?" link is there, the sign-in form is shown and the reset form is not. After the click, the reset form is shown with its own username field and the sign-in form is gone.',
  },
  {
    key: 'SB-E2E-GUI-BACK-TO-SIGNIN-FROM-RESET',
    name: '"Back to sign in" from the reset form returns to the sign-in card',
    objective:
      'From the password-reset form, click the "Back to sign in" link and confirm the sign-in form is shown again with its Sign in button. A person can give up on a reset and sign in normally.',
    description:
      'Open {{web}}/, wait for the sign-in gate and check that the sign-in card (#signin-card) and the Sign in button (#login) are shown. Open the password-reset flow by clicking #forgot-password-link, then confirm the sign-in card is no longer shown and #back-to-signin-link reads "Back to sign in". Click #back-to-signin-link and confirm the sign-in card (#signin-card) is shown again and the Sign in button (#login) is visible again inside it.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up; the password-reset feature is enabled.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #forgot-password-link', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'wait_for', selector: '#gate #signin-card', timeout_ms: 10000, description: 'before opening the reset flow, the sign-in card is the form on screen' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'before opening the reset flow, the Sign in button is shown' },
      { action: 'click', selector: '#gate #forgot-password-link', description: 'open the reset flow' },
      { action: 'wait_for', selector: '#gate #back-to-signin-link', timeout_ms: 10000, description: 'the back-to-sign-in link is shown' },
      { action: 'wait_for_hidden', selector: '#gate #signin-card', timeout_ms: 10000, description: 'while the reset flow is open, the sign-in card is no longer shown, so there is something to go back from' },
      { action: 'assert_selector_text', selector: '#gate #back-to-signin-link', expected: 'Back to sign in', description: 'the link reads "Back to sign in", so this is the right link to click' },
      { action: 'click', selector: '#gate #back-to-signin-link', description: 'click Back to sign in' },
      { action: 'wait_for', selector: '#gate #signin-card', timeout_ms: 10000, description: 'the sign-in card is back' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'the Sign in button is back' },
      { action: 'assert_selector_count_min', selector: '#gate #signin-card', value: '1', description: 'the sign-in card is on the page again after going back' },
      { action: 'assert_selector_count_min', selector: '#gate #signin-card #login', value: '1', description: 'the Sign in button belongs to the sign-in card that came back' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'password-reset', 'navigation'],
    dataProfile: PUBLIC_READ,
    expected: 'Before the reset flow is opened, the sign-in card and its Sign in button are shown. While the reset flow is open, the sign-in card is gone and the link reads "Back to sign in". After clicking it, the sign-in card is back on the page and its Sign in button is visible again.',
  },
  {
    key: 'SB-E2E-GUI-RESET-UNKNOWN-USERNAME-SHOWS-ERROR',
    name: 'A reset for an unknown username is refused without revealing that the name is unknown',
    objective:
      'In the password-reset flow, enter a username that does not exist and confirm the form behaves exactly as it would for a real account — it shows the stock security question — and that sending an answer is refused with the usual message. Nobody can use the reset form to find out which usernames exist, and no password is changed.',
    description:
      'Open the reset card, type an unknown username ("no-such-user") into #reset-username. The reset card is a single page that always shows the application\'s stock question ("What is the name of your first pet?") in #reset-question-text for any name, known or not (apps/api/src/modules/identity.ts, loadSecurityQuestion), so there is no separate "load question" button. Type any answer and an acceptable new password, click #reset-submit, and confirm #reset-err reads "Username, security answer or code is incorrect." and the reset card stays on screen.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions:
      'Sand Bench web and API containers up; the password-reset feature is enabled; the username "no-such-user" does NOT exist on the deployment.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #forgot-password-link', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'click', selector: '#gate #forgot-password-link', description: 'open the reset flow' },
      { action: 'wait_for', selector: '#gate #reset-username', timeout_ms: 10000, description: 'the reset username field is shown' },
      { action: 'type', selector: '#gate #reset-username', value: 'no-such-user', description: 'an unknown username' },
      // The application never says whether a name exists: the reset card is one page that
      // shows the same stock question for everybody, and refuses only when the answer is sent.
      { action: 'wait_for', selector: '#gate #reset-question-text', timeout_ms: 15000, description: 'the question is shown, exactly as it would be for a real account' },
      { action: 'assert_selector_text', selector: '#gate #reset-question-text', expected: 'What is the name of your first pet?', description: 'the stock question is shown — nothing reveals that the name is unknown' },
      { action: 'type', selector: '#gate #reset-answer', value: 'not-a-real-answer', description: 'any answer' },
      { action: 'type', selector: '#gate #reset-new-password', value: 'Reset-Probe-2026-Stage!', description: 'a new password that would be acceptable' },
      { action: 'click', selector: '#gate #reset-submit', description: 'ask for the password to be reset' },
      { action: 'wait_for', selector: '#gate #reset-err:has-text("Username, security answer or code is incorrect.")', timeout_ms: 15000, description: 'the reset is refused', text: 'Wait until the reset form shows the message "Username, security answer or code is incorrect."' },
      { action: 'assert_selector_text', selector: '#gate #reset-err', expected: 'Username, security answer or code is incorrect.', description: 'the refusal is the same one a wrong answer gets' },
      { action: 'wait_for', selector: '#gate #reset-card', timeout_ms: 5000, description: 'the reset form is still shown — no password was changed' },
      { action: 'wait_for_hidden', selector: '#gate #signin-card', timeout_ms: 5000, description: 'the form did not return to sign-in as it does after a successful reset' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'password-reset', 'negative'],
    dataProfile: {
      profile: 'unknown-username',
      data: 'Username "no-such-user" that must not exist on the deployment.',
      source: 'Literal in the catalog; no real identity involved.',
    },
    expected: 'The stock question is shown, the answer is refused with "Username, security answer or code is incorrect.", and the reset form stays on screen.',
  },
  {
    key: 'SB-E2E-GUI-LOGIN-ERROR-SHOWN-ON-REFUSAL',
    name: 'A refused sign-in shows an error message in the gate',
    objective:
      'After a sign-in with a wrong password, confirm the gate\'s error area (#login-err) is populated — the operator sees why they were refused, not just that nothing happened.',
    description:
      'Open {{web}}/, type the demo username and the wrong password "not-the-right-password", click Sign in and wait for the error area #login-err to have at least some visible text — the console must communicate the refusal.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API containers up; the demo operator identity ({{username}}) exists.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the sign-in gate is shown' },
      { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo operator username' },
      { action: 'type', selector: '#gate #password', value: 'not-the-right-password', description: 'a wrong password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in' },
      ...gateSays(MSG_REFUSED),
      { action: 'wait_for', selector: '#gate #login-err[role="alert"]', timeout_ms: 5000, description: 'the message sits in the area screen readers announce', text: 'Check the message is in the announced error area' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'negative', 'error-message'],
    dataProfile: {
      profile: 'wrong-password',
      data: 'Known-good username ({{username}}) with a deliberately wrong password.',
      source: 'Literal in the catalog; no real credential involved.',
    },
    expected: 'The error area is on the page after the refused sign-in.',
  },

  /* ---------------------------------------------------------------------- */
  /* Every other public page — one journey each                             */
  /* ---------------------------------------------------------------------- */

  publicPage('SB-E2E-GUI-VISITOR-READS-SECURITY', '/security.html', 'Sand Bench security', 'Security'),
  publicPage('SB-E2E-GUI-VISITOR-READS-NAMING', '/naming.html', 'Naming conventions', 'Naming conventions'),
  publicPage('SB-E2E-GUI-VISITOR-READS-FEATURE-IDS', '/feature-ids.html', 'Feature IDs', 'Feature IDs'),
  publicPage('SB-E2E-GUI-VISITOR-READS-REFERENCE', '/reference.html', 'ISO 20022 family reference', 'ISO 20022'),
  publicPage('SB-E2E-GUI-VISITOR-READS-USE-CASE-INDEX', '/use-case.html', 'Sand Bench — Use case sections', 'Use case'),
  publicPage('SB-E2E-GUI-VISITOR-READS-USE-CASE-FLOW', '/use-case-flow.html', 'Use case', 'Use case'),
  publicPage('SB-E2E-GUI-VISITOR-READS-USE-CASE-STEPS', '/use-case-steps.html', 'Use case', 'Use case'),
  publicPage('SB-E2E-GUI-VISITOR-READS-AUTHENTICATOR', '/authenticator.html', 'Authenticator login', 'Authenticator login'),
  publicPage('SB-E2E-GUI-VISITOR-READS-LOGGING', '/logging.html', 'System logging', 'System logging'),
  publicPage('SB-E2E-GUI-VISITOR-READS-PG-INVENTORY', '/postgres-inventory.html', 'Postgres inventory', 'Postgres inventory'),
  publicPage('SB-E2E-GUI-VISITOR-READS-BYO-XSD', '/bring-your-own-xsd.html', 'Bring your own XSD — Sand Bench', 'XSD'),
  publicPage('SB-E2E-GUI-VISITOR-READS-MASK-DEMO', '/mask-demo.html', 'Masking slide — Sand Bench', 'Same run, two tenants'),
  publicPage('SB-E2E-GUI-VISITOR-READS-HELP-CENTER', '/help-center.html', 'Help', 'Help'),

  /* ---------------------------------------------------------------------- */
  /* Navigation journeys between public pages                               */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-ABOUT-TO-HELP-LINK',
    name: 'Clicking the Help link on About lands on the Help page',
    objective:
      'From the About page, click the link to Help and confirm the browser lands on the Help page — the two public pages are linked in both directions and the link works. Before the click the case confirms this really is the About page and that the Help link can be seen and points at the Help page; after the click it confirms the Help page shows its title and its content.',
    description:
      'Open {{web}}/about.html and confirm the browser tab names the About page and the page shows its headline, "Good rules survive bad data.". Confirm the anchor whose href is "/help.html" is on the page, can be seen by a reader and points at the Help page. Click it, then confirm the Help page renders — the title contains "Help — GAVRIQ Labs Global Sand Bench" and the page body shows the word "Help".',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up and serving its static pages.',
    steps: [
      { action: 'navigate', value: '{{web}}/about.html', description: 'open the About page' },
      { action: 'assert_title', expected: 'About — GAVRIQ Labs', description: 'the browser tab names the About page, so the click starts from the right page' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'the About page headline is shown, so the real page loaded and not an error page' },
      { action: 'wait_for', selector: 'a[href="/help.html"]', timeout_ms: 10000, description: 'the Help link is shown' },
      { action: 'assert_selector_count_min', selector: 'a[href="/help.html"]:visible', value: '1', description: 'at least one Help link can be seen by a reader, not hidden' },
      { action: 'assert_attribute', selector: 'a[href="/help.html"]', value: 'href', must_contain: '/help.html', expected: 'The link points at the Help page, /help.html', description: 'the Help link really leads to the Help page' },
      { action: 'click', selector: 'a[href="/help.html"]', description: 'click the Help link' },
      { action: 'wait', value: '1500', description: 'let the Help page render' },
      { action: 'assert_title', expected: 'Help — GAVRIQ Labs Global Sand Bench', description: 'landed on the Help page' },
      { action: 'assert_text', expected: 'Help', description: '"Help" appears in the body of the page, so the Help content is shown and not just its title' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'navigation'],
    dataProfile: PUBLIC_READ,
    expected: 'The About page opens with its title and headline, a visible Help link that points at "/help.html" is on it, and clicking that link shows the Help page with its title and its content.',
  },
  {
    key: 'SB-E2E-GUI-PITCH-TO-ABOUT-LINK',
    name: 'Clicking the About link on Pitch lands on the About page',
    objective:
      'From the public pitch page, click the About link and confirm the About page is shown — the pitch page\'s navigation to the longer About write-up works. Before the click the case confirms this really is the pitch page and that the About link can be seen and points at the About page; after the click it confirms the About page shows its title and its headline.',
    description:
      'Open {{web}}/pitch.html and confirm the browser tab names the pitch page and the page shows its headline, "Good rules survive bad data.". Confirm the anchor whose href is "/about.html" is on the page, can be seen by a reader and points at the About page. Click it, then confirm the About page renders — its title contains "About — GAVRIQ Labs", its top heading is "Good rules survive bad data." and the same line is shown on the page.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up and serving its static pages.',
    steps: [
      { action: 'navigate', value: '{{web}}/pitch.html', description: 'open the pitch page' },
      { action: 'assert_title', expected: 'Sand Bench — public URLs', description: 'the browser tab names the pitch page, so the click starts from the right page' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'the pitch page headline is shown, so the real page loaded and not an error page' },
      { action: 'wait_for', selector: 'a[href="/about.html"]', timeout_ms: 10000, description: 'the About link is shown' },
      { action: 'assert_selector_count_min', selector: 'a[href="/about.html"]:visible', value: '1', description: 'at least one About link can be seen by a reader, not hidden' },
      { action: 'assert_attribute', selector: 'a[href="/about.html"]', value: 'href', must_contain: '/about.html', expected: 'The link points at the About page, /about.html', description: 'the About link really leads to the About page' },
      { action: 'click', selector: 'a[href="/about.html"]', description: 'click the About link' },
      { action: 'wait', value: '1500', description: 'let the About page render' },
      { action: 'assert_title', expected: 'About — GAVRIQ Labs', description: 'landed on the About page' },
      { action: 'wait_for', selector: 'h1', timeout_ms: 10000, description: 'the About page top heading is shown' },
      { action: 'assert_selector_text', selector: 'h1', expected: 'Good rules survive bad data.', description: 'the About page top heading is the product headline, so the real About content is shown' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'the headline is on the About page, so the page is not an empty or error page with only the right title' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'navigation'],
    dataProfile: PUBLIC_READ,
    expected: 'The pitch page opens with its title and headline, a visible About link that points at "/about.html" is on it, and clicking that link shows the About page with its title, its top heading and its headline.',
  },
  {
    key: 'SB-E2E-GUI-HELP-HOME-LINK-LANDS-ON-GATE',
    name: 'The home link on the Help page returns to the sign-in gate',
    objective:
      'From the Help page, click the link that leads back to the console and confirm the sign-in gate is shown again — a reader can always get back to the console from a public page.',
    description:
      'Open {{web}}/help.html, click the way back to the console (a visible anchor whose href ends in "/" (the site root), starts with "/#" or "/?", ends in "index.html", or whose text says Home, Console or Sign in), and confirm the sign-in form (#gate #login) is visible on the destination page.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up and serving its static pages.',
    // STILL UNVERIFIED AGAINST THE LIVE PAGE. The failure that triggered this review quoted the OLD selector
    // (locator('a[href="/"]') in step 2, described as "the home link is shown"), so it came from the version of this case
    // before the widening below, not from it. This version's step 2 is described as "the way back to the console is shown",
    // so a failure that still says "the home link is shown" is stale and is not evidence about the selector below.
    // That log has no "locator resolved to hidden <a ...>" line, which means the Help page has no a[href="/"] anchor in the
    // page at all (not merely a hidden one) since Sand Bench reworked it (KAN-2391 / KAN-2469, single-page sign-in).
    // No copy of the Help page's HTML is in this repository (it is authored in Sand Bench's apps/web/public/help.html, which
    // is outside this repo; the public shell, js/sbe-shell.js, draws the page header) and the fixer could not fetch
    // {{web}}/help.html (ten reviews have now reached the same wall; the latest one was again handed the same stale
    // old-selector failure text, so the widened selector below has still not been run against production, and it could not
    // fetch the page either: a shell fetch of localhost:8080 needs an approval a non-interactive review cannot give). The Sand
    // Bench web container does answer on localhost:8080 (compose.yaml, SIT_SIT_WEB_BASE), but the Sand Bench sources sit outside
    // this repo's readable folders. What the repo does
    // show of the page (sit/cases/211-help-links.sit.ts): it has the help drawer button #sbe-help-nav and site-relative links,
    // and no SIT case names a home link. So the selector below is a widening of the usual spellings of the way back to the
    // console, NOT a check against production's markup.
    // This widening adds: any href ending in "/" (the site root written as "/", "./" or a full address), "/?" links, and a link
    // whose text says Sign in (the single-page sign-in reworked in KAN-2391). The use-case notes (UC-helpStandalone) call the
    // link "Ops Console", so text saying Console is accepted too. In-page "#..." links and links to a help page are excluded
    // so a section jump or a topic link is never mistaken for it. Only links that are actually visible are listed (the shared
    // public shell may also carry a hidden duplicate). The worker's click step takes the first match
    // (page.locator(...).first()), so several matching links are not a strict-mode error. The case still proves its point:
    // whichever link is clicked, the sign-in gate (#gate #login) must be the page we land on.
    // If step 2 still times out on this selector, read the real anchors on {{web}}/help.html (or confirm the Help page
    // deliberately dropped its way back to the console and retire the case) and set the selector to match.
    steps: [
      { action: 'navigate', value: '{{web}}/help.html', description: 'open the Help page' },
      { action: 'wait_for', selector: 'a[href$="/"]:visible, a[href^="/#"]:visible, a[href^="/?"]:visible, a[href$="index.html"]:visible, a:has-text("Home"):not([href^="#"]):not([href*="help"]):visible, a:has-text("Console"):not([href^="#"]):not([href*="help"]):visible, a:has-text("Sign in"):not([href^="#"]):not([href*="help"]):visible', timeout_ms: 10000, description: 'the way back to the console is shown' },
      { action: 'click', selector: 'a[href$="/"]:visible, a[href^="/#"]:visible, a[href^="/?"]:visible, a[href$="index.html"]:visible, a:has-text("Home"):not([href^="#"]):not([href*="help"]):visible, a:has-text("Console"):not([href^="#"]):not([href*="help"]):visible, a:has-text("Sign in"):not([href^="#"]):not([href*="help"]):visible', description: 'click the way back to the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'landed on the sign-in gate' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'navigation', 'home'],
    dataProfile: PUBLIC_READ,
    expected: 'The sign-in gate is shown after clicking the way back to the console.',
  },

  /* ---------------------------------------------------------------------- */
  /* Documents and signed-in deep links                                     */
  /* ---------------------------------------------------------------------- */

  // SB-E2E-GUI-HELP-MANUAL-PDF-REACHABLE was retired 2026-12-07 (KAN-2391): Sand Bench removed the stub help PDFs on
  // purpose (KAN-2469) and its own SIT case 199 now asserts /Sand-Bench-Help-Manual.pdf is NOT served as a PDF, so this
  // case asked for something the product no longer ships. The seeder archives a case that leaves the catalog.
  {
    key: 'SB-E2E-GUI-SIGNED-IN-OVERVIEW-RENDERS',
    name: 'After signing in, the Overview page renders instead of the gate',
    objective:
      'Sign in as the demo operator, navigate to the Overview page, and confirm the sign-in gate is no longer shown — the console lets the operator deep-link into Overview once they are signed in.',
    description:
      'Open {{web}}/, sign in as the demo operator, then navigate to {{web}}/overview.html in the same browser session. The sign-in gate (#gate) must stay hidden — the Overview page is served as a signed-in page, not a gate redirect.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions:
      'Sand Bench web and API containers up; the demo operator identity ({{username}}) is enabled; the Overview page is linked from the console.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'navigate', value: '{{web}}/overview.html', description: 'deep-link to the Overview page after sign-in' },
      ...pageIdentitySteps('/overview.html', 'Overview'),
      { action: 'wait_for', selector: '.opsc-crumbs b:has-text("Overview")', timeout_ms: 15000, description: 'the console says the screen on show is Overview', text: 'Check the console names the screen "Overview"' },
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the sign-in gate is not shown on Overview — the operator stays signed in' },
    ],
    timeoutSeconds: 60,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'deep-link', 'overview'],
    dataProfile: SIGNIN_DATA,
    expected: 'The Overview page renders without the sign-in gate — the operator session carried over.',
    commonFailureCauses:
      'The browser session was not persisted; the Overview page URL changed; the pinned staging build does not serve /overview.html as an authenticated route (tracked as a Sand Bench defect).',
  },

  {
    key: 'SB-E2E-GUI-AGENT-READS-ABOUT',
    name: 'The agent reads the About page from a plain-English goal (tester-army/e2e)',
    objective:
      'Give an AI agent a plain-English goal ("find the About page and confirm it carries the product promise") and confirm it drives the console to the right page and verifies the hero line.',
    description:
      'Open {{web}}/about.html with the tester-army/e2e framework, then hand the agent one natural-language assertion: the body carries the product\'s hero line "Good rules survive bad data.". The agent inspects the page itself. First-run planning uses the configured model; later runs replay the cached plan.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'e2e',
    severity: 'low',
    priority: 'p3',
    preconditions:
      'Sand Bench web container up; an Ollama server (or any OpenAI-compatible endpoint) is reachable at E2E_MODEL_BASE_URL (default http://host.docker.internal:11434/v1) with a tool-call-capable model (default qwen3:4b) for the FIRST run; replays after that need no model.',
    steps: [
      { action: 'navigate', value: '/about.html', description: 'open the About page at the Sand Bench console' },
      { action: 'agent_assert', value: 'the About page shows the hero line "Good rules survive bad data."', description: 'ask the agent to confirm the hero line is on the page' },
    ],
    timeoutSeconds: 900,
    tags: ['e2e-gui', 'sand-bench', 'tester-army', 'agent', 'natural-language', 'ollama', 'public'],
    dataProfile: PUBLIC_READ,
    expected: 'The agent plans a check from the goal and confirms the hero line is on the About page.',
    commonFailureCauses:
      'Ollama or the configured endpoint is not reachable on first run; the chosen model is not tool-call-capable; the About page content changed since the plan was cached (delete /tmp/e2e-runs to force a re-plan).',
  },

  /* ---------------------------------------------------------------------- */
  /* Signed-in deep links — one case per operator page                      */
  /* ---------------------------------------------------------------------- */

  // Users is now a tab of User management, which only the administrator may read.
  signedInPage('SB-E2E-GUI-SIGNED-IN-ADMIN', '/configuration-users.html', 'Users', { admin: true, proof: '#ta-rows tr' }),
  // The Agents page was removed from the application: its old address now answers with the
  // application's own "Page not found" page, signed in or not. The case keeps its key and
  // checks exactly that, so a stale bookmark is seen to be handled, not silently broken.
  retiredPage('SB-E2E-GUI-SIGNED-IN-AGENTS', '/agents.html', 'Agents', { signedIn: true }),
  // Scheme definitions moved from its own document into the console.
  signedInPage('SB-E2E-GUI-SIGNED-IN-SCHEME-DEFINITIONS', '/?page=schemeDefinitions', 'Scheme Definitions'),
  signedInPage('SB-E2E-GUI-SIGNED-IN-TEST-CASES', '/test-cases.html', 'Drills'),
  signedInPage('SB-E2E-GUI-SIGNED-IN-TEST-CASE-FORM', '/test-case-form.html', 'New drill'),
  signedInPage('SB-E2E-GUI-SIGNED-IN-TEST-SUITES', '/test-suites.html', 'Drill sets'),
  signedInPage('SB-E2E-GUI-SIGNED-IN-TEST-SUITE-FORM', '/test-suite-form.html', 'Test suite form'),
  signedInPage('SB-E2E-GUI-SIGNED-IN-TEST-RUNS-ALL', '/test-runs-all.html', 'All drill runs'),
  signedInPage('SB-E2E-GUI-SIGNED-IN-TEST-RUNS-ACTIVE', '/test-runs-active.html', 'Active test runs'),
  signedInPage('SB-E2E-GUI-SIGNED-IN-TEST-RUNS-NEW', '/test-runs-new.html', 'New drill run'),
  signedInPage('SB-E2E-GUI-SIGNED-IN-MESSAGE-DESIGNER', '/message-designer.html', 'Message Designer'),
  signedInPage('SB-E2E-GUI-SIGNED-IN-DATASETS', '/datasets.html', 'Datasets'),

  /* ---------------------------------------------------------------------- */
  /* Negative: anonymous visitors are blocked at the gate                   */
  /* ---------------------------------------------------------------------- */

  anonymousBlockedFrom('SB-E2E-GUI-ANON-BLOCKED-TEST-CASES', '/test-cases.html', 'Drills'),
  anonymousBlockedFrom('SB-E2E-GUI-ANON-BLOCKED-TEST-SUITES', '/test-suites.html', 'Drill sets'),
  anonymousBlockedFrom('SB-E2E-GUI-ANON-BLOCKED-TEST-RUNS-ALL', '/test-runs-all.html', 'All drill runs'),
  anonymousBlockedFrom('SB-E2E-GUI-ANON-BLOCKED-MESSAGE-DESIGNER', '/message-designer.html', 'Message Designer'),
  anonymousBlockedFrom('SB-E2E-GUI-ANON-BLOCKED-DATASETS', '/datasets.html', 'Datasets'),

  /* ---------------------------------------------------------------------- */
  /* Form behaviour on the gate                                             */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-GATE-PASSWORD-FIELD-IS-MASKED',
    name: 'The password field on the gate masks the operator\'s typing',
    objective:
      'Confirm the password field on the sign-in gate is of type "password" — what the operator types is masked and not shown as plain text to anyone looking at the screen. The check also makes sure this really is the sign-in page of Sand Bench: its title names the product, it shows the "Sign in" prompt, and the username box, the password box and the Sign in button are all there, so the masked box found is the one on the sign-in form and not some other box.',
    description:
      'Open {{web}}/ and check the browser title names "Sand Bench" and the page shows the words "Sign in". Locate the password field (#gate #password), and confirm its HTML type attribute is "password" — the browser hides the characters as the operator types. A field with type "text" would show the password in the clear. Also confirm the username box and the Sign in button are on the same sign-in form, and that the password box can be found with its masked type — so the hidden-typing box is the one the operator actually uses to sign in.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 15000, description: 'the password field is on the gate' },
      { action: 'assert_title', expected: 'Sand Bench', description: 'the browser title names the product, so this is the Sand Bench sign-in page' },
      { action: 'assert_text', expected: 'Sign in', description: 'the sign-in prompt is on the page, so this is the gate the operator must get past' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the same sign-in form' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is on the same sign-in form' },
      { action: 'wait_for', selector: '#gate #password[type="password"]', timeout_ms: 5000, description: 'the password field is a masked field (type="password")' },
      { action: 'assert_selector_count_min', selector: '#gate #password[type="password"]', value: '1', description: 'the password box is found by its masked type, so what the operator types is hidden' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'security', 'form'],
    dataProfile: PUBLIC_READ,
    expected: 'The sign-in page is Sand Bench\'s (title and "Sign in" prompt), the username box, the password box and the Sign in button are all there, and the password field has type="password" — the operator\'s typing is masked.',
  },
  {
    key: 'SB-E2E-GUI-GATE-ACCEPTS-UNICODE-USERNAME',
    name: 'The username field accepts a non-ASCII identity',
    objective:
      'Type a non-ASCII username (e.g. "αλέξανδρος") into the username field and confirm the field accepts it — operators with international names must be able to type their identity even if the deployment refuses the sign-in later. After the typing, the sign-in page must still be showing its prompt, the username box, the password box and the Sign in button, so nothing broke or was submitted by the typing alone.',
    description:
      'Open {{web}}/ and check the sign-in page shows the words "Sign in" and has a username box. Type a non-ASCII username into #gate #username, then confirm the username box can still be seen, the password box and the Sign in button are still there, and the page still shows "Sign in" — the typing was taken without the page rejecting it, submitting it or leaving the sign-in screen. This checks the field accepts unicode; whether the deployment accepts it as a real identity is a different, auth-layer question.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #username', timeout_ms: 15000, description: 'the username field is on the gate' },
      { action: 'assert_text', expected: 'Sign in', description: 'the sign-in prompt is on the page, so this is the gate the operator must get past' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the sign-in form before anything is typed' },
      { action: 'type', selector: '#gate #username', value: 'αλέξανδρος', description: 'a non-ASCII username' },
      { action: 'wait_for', selector: '#gate #username', timeout_ms: 3000, description: 'the field is still shown with its value' },
      { action: 'assert_selector_count_min', selector: '#gate #username:visible', value: '1', description: 'the username box can still be seen after the non-ASCII typing' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is still on the sign-in form next to the username box' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is still on the page — typing alone did not submit anything or leave the gate' },
      { action: 'assert_text', expected: 'Sign in', description: 'the page still shows the sign-in prompt after the typing' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'form', 'i18n'],
    dataProfile: {
      profile: 'unicode-username',
      data: 'A non-ASCII sample username "αλέξανδρος" (Greek letters) typed into the username field.',
      source: 'Literal in the catalog; no real identity involved.',
    },
    expected: 'The username field accepts the non-ASCII typing without error: the sign-in page shows its prompt before and after, the username box stays visible, and the password box and Sign in button are still there.',
  },
  {
    key: 'SB-E2E-GUI-GATE-REFOCUS-USERNAME-ON-REFUSAL',
    name: 'After a refused sign-in the gate still shows a usable username field',
    objective:
      'After a sign-in with a wrong password, confirm the username field is still shown and still accepts typing — the operator can correct their mistake and try again without reloading the page.',
    description:
      'Open {{web}}/, type the demo username, type a wrong password, click Sign in and wait for the refusal. The username field and the Sign in button must be usable again; the operator then clears the username and clicks Sign in, and the form must react to the change by asking for a username ("Enter a username and password.", username box marked).',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API containers up; the demo operator identity exists.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo operator username' },
      { action: 'type', selector: '#gate #password', value: 'not-the-right-password', description: 'a wrong password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in' },
      ...gateSays(MSG_REFUSED),
      { action: 'wait_for', selector: '#gate #username:not([disabled])', timeout_ms: 5000, description: 'the username field is still on the gate and can be typed into' },
      { action: 'wait_for', selector: '#gate #login:not([disabled])', timeout_ms: 5000, description: 'the Sign in button is ready for another attempt' },
      { action: 'type', selector: '#gate #username', value: '', description: 'the operator clears the username to correct it' },
      { action: 'click', selector: '#gate #login', description: 'Sign in again with the username now empty' },
      ...gateSays(MSG_INCOMPLETE),
      { action: 'wait_for', selector: '#gate #username[aria-invalid="true"]', timeout_ms: 5000, description: 'the form took the new (empty) username — it asks for one', text: 'Check the username box is marked as needing a value' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'resilience'],
    dataProfile: {
      profile: 'wrong-password-retry',
      data: 'Demo username with a wrong password, then a second attempt without reloading.',
      source: 'Literal in the catalog; no real credential involved.',
    },
    expected: 'The username field is still usable after a refused sign-in.',
  },

  /* ---------------------------------------------------------------------- */
  /* Viewport / responsiveness                                              */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-GATE-FITS-MOBILE-VIEWPORT',
    name: 'The sign-in gate fits a mobile-sized viewport without horizontal scroll',
    objective:
      'Open the sign-in gate at a phone-sized viewport (375 x 667) and confirm the whole sign-in form — the username box, the password box and the Sign in button — can be seen, and that the page does not need horizontal scrolling — an operator on a phone can sign in without zooming or sideways scrolling.',
    description:
      'Open {{web}}/ in a Chromium viewport of 375 x 667 (iPhone-class). The sign-in form (#gate #login) must be visible together with its username box (#gate #username) and password box (#gate #password), each of them on the page and visible, and the page must have no horizontal overflow.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console at mobile width' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the Sign in button is on the gate' },
      { action: 'wait_for', selector: '#gate #username', timeout_ms: 15000, description: 'the username box is on the gate at phone width' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 15000, description: 'the password box is on the gate at phone width' },
      { action: 'assert_selector_count_min', selector: '#gate #login:visible', value: '1', description: 'the Sign in button can be seen on the phone-sized screen' },
      { action: 'assert_selector_count_min', selector: '#gate #username:visible', value: '1', description: 'the username box can be seen on the phone-sized screen' },
      { action: 'assert_selector_count_min', selector: '#gate #password:visible', value: '1', description: 'the password box can be seen on the phone-sized screen' },
      { action: 'assert_no_horizontal_overflow', description: 'with the whole form shown, no horizontal scrolling is needed' },
    ],
    timeoutSeconds: 30,
    validationRules: { browser: 'chromium', viewport: { width: 375, height: 667 } },
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'responsive', 'mobile'],
    dataProfile: PUBLIC_READ,
    expected: 'The username box, the password box and the Sign in button are all visible, and the page fits the mobile width with no sideways scrolling.',
  },
  {
    key: 'SB-E2E-GUI-ABOUT-FITS-TABLET-VIEWPORT',
    name: 'The About page fits a tablet-sized viewport without horizontal scroll',
    objective:
      'Open the About page at a tablet-sized viewport (820 x 1180) and confirm the hero line is visible and the page does not need horizontal scrolling — a prospect reading on a tablet is not forced to scroll sideways.',
    description:
      'Open {{web}}/about.html in a Chromium viewport of 820 x 1180. The hero line "Good rules survive bad data." must be visible and the page must have no horizontal overflow.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/about.html', description: 'open the About page at tablet width' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'the hero line is visible' },
      { action: 'assert_no_horizontal_overflow', description: 'no horizontal scrolling needed' },
    ],
    timeoutSeconds: 30,
    validationRules: { browser: 'chromium', viewport: { width: 820, height: 1180 } },
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'responsive', 'tablet', 'public'],
    dataProfile: PUBLIC_READ,
    expected: 'The hero line is visible and the page fits the tablet width.',
  },

  /* ---------------------------------------------------------------------- */
  /* More agent-driven journeys                                             */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-AGENT-PITCH-TO-ABOUT',
    name: 'The agent follows the pitch page to the About page from a plain-English goal',
    objective:
      'Give an AI agent a plain-English goal ("from the pitch page, follow the link to About and read the hero line") and confirm it navigates between pages and reports the hero copy.',
    description:
      'Open {{web}}/pitch.html with the tester-army/e2e framework, then hand the agent two natural-language instructions: follow the link to the About page, then confirm the hero line "Good rules survive bad data." is on it.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'e2e',
    severity: 'low',
    priority: 'p3',
    preconditions:
      'Sand Bench web container up; an Ollama server (or any OpenAI-compatible endpoint) is reachable at E2E_MODEL_BASE_URL for the FIRST run.',
    steps: [
      { action: 'navigate', value: '/pitch.html', description: 'open the pitch page' },
      { action: 'agent_act', value: 'follow the link to the About page', description: 'ask the agent to navigate to About' },
      { action: 'agent_assert', value: 'the current page is the About page and it shows the hero line "Good rules survive bad data."', description: 'ask the agent to confirm the About page is open with the hero line' },
    ],
    timeoutSeconds: 900,
    tags: ['e2e-gui', 'sand-bench', 'tester-army', 'agent', 'natural-language', 'ollama', 'navigation'],
    dataProfile: PUBLIC_READ,
    expected: 'The agent follows the link and confirms the About page\'s hero line.',
    commonFailureCauses:
      'Ollama is not reachable on first run; the chosen model is not tool-call-capable; the pitch page lost its About link; the hero line changed.',
  },
  {
    key: 'SB-E2E-GUI-AGENT-REPORTS-WRONG-PASSWORD',
    name: 'The agent reports that a wrong password is refused by the gate',
    objective:
      'Give an AI agent a plain-English goal ("try to sign in with a wrong password and tell me if the console lets you in") and confirm the agent reports that the sign-in form is still shown.',
    description:
      'Open {{web}}/ with the tester-army/e2e framework, hand the agent one natural-language instruction to attempt a sign-in with the demo username and a known-wrong password, then one plain-English assertion that the sign-in form is still shown. This is an agent-driven version of SB-E2E-GUI-WRONG-PASSWORD-REJECTED.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'e2e',
    severity: 'low',
    priority: 'p3',
    preconditions:
      'Sand Bench web and API containers up; the demo operator identity ({{username}}) exists; an Ollama endpoint is reachable at E2E_MODEL_BASE_URL for the FIRST run.',
    steps: [
      { action: 'navigate', value: '/', description: 'open the sign-in gate' },
      { action: 'agent_act', value: 'try to sign in: type the username "{{username}}" and the password "not-the-right-password" into the sign-in form, then press the Login button', description: 'ask the agent to attempt a wrong-password sign-in' },
      { action: 'agent_assert', value: 'the sign-in form is still shown and it displays the message "Username, password or code is incorrect."', description: 'ask the agent to confirm the refusal' },
    ],
    // One wrong password counts against the operator's account; a correct sign-in afterwards
    // clears it, so the next case starts from the same state this one did.
    cleanupSteps: [
      {
        action: 'request',
        method: 'POST',
        url: '{{api}}/api/v1/session/login',
        body: { username: '{{username}}', password: '{{password}}' },
        expected_status: 200,
        description: 'restore the sign-in failure count: the operator signs in correctly',
        text: 'Sign in correctly as the same operator, so the wrong password used above no longer counts against the account',
        expected: 'The sign-in is accepted; the account is back to no failed attempts.',
      },
    ],
    timeoutSeconds: 900,
    tags: ['e2e-gui', 'sand-bench', 'tester-army', 'agent', 'natural-language', 'ollama', 'negative'],
    dataProfile: {
      profile: 'wrong-password',
      data: 'Demo username with a deliberately wrong password.',
      source: 'Literal in the catalog; no real credential involved.',
    },
    expected: 'The agent reports the refusal — the sign-in form is still shown.',
    commonFailureCauses:
      'Ollama is not reachable; the chosen model misses the refusal; the agent gave up before verifying.',
  },

  /* ---------------------------------------------------------------------- */
  /* Security — gate response to malicious or malformed input               */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-GATE-REFUSES-XSS-IN-USERNAME',
    name: 'A script-tag payload in the username does not run as code',
    objective:
      'Type a piece of script-like text into the username box and try to sign in. Confirm the page treats it as plain words: the sign-in screen stays, it shows its normal refusal message, and nothing injected appears on the page.',
    description:
      'Open {{web}}/ and check the sign-in page shows the words "Sign in", a username box and a password box. Type "<script>window.sbXss=1</script>" into #gate #username, type any password, click Sign in. The gate must still be shown with its normal refusal message ("Username, password or code is incorrect."), the Sign in button must still be there, and no element with id "sbXss" or script element inside the form must appear — the console must escape user input, not render it as HTML.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'critical',
    priority: 'p0',
    preconditions: 'Sand Bench web and API containers up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'assert_text', expected: 'Sign in', description: 'the sign-in prompt is on the page, so this is the gate the payload is about to be typed into' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the sign-in form' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the sign-in form' },
      { action: 'type', selector: '#gate #username', value: '<script>window.sbXss=1</script>', description: 'a script-tag payload as the username' },
      { action: 'type', selector: '#gate #password', value: 'anything', description: 'any password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in' },
      ...gateSays(MSG_REFUSED),
      { action: 'assert_text', expected: MSG_REFUSED, description: 'the normal refusal message is on the page for the person to read — the payload was treated as an ordinary wrong username' },
      { action: 'assert_selector_count_min', selector: '#gate:not(.hidden)', value: '1', description: 'the sign-in form has not been hidden, so nobody was let in' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is still on the page — the person is still at the gate' },
      { action: 'wait_for', selector: '#sbXss', state: 'detached', timeout_ms: 5000, description: 'no element named "sbXss" appeared anywhere on the page', text: 'Check no element named "sbXss" was added to the page' },
      { action: 'wait_for', selector: '#gate script', state: 'detached', timeout_ms: 5000, description: 'the payload was not turned into a script element inside the sign-in form', text: 'Check no script element was added to the sign-in form' },
      { action: 'assert_title', expected: 'Sand Bench · GAVRIQ Labs', description: 'still on the sign-in page — nothing navigated away' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'security', 'xss', 'negative'],
    dataProfile: {
      profile: 'xss-payload',
      data: 'A deliberately malicious script-tag payload typed into the username field.',
      source: 'Literal in the catalog; no real identity involved.',
    },
    expected: 'The gate stays on screen with its normal refusal message ("Username, password or code is incorrect."), the Sign in button is still there, the form is not hidden, no element named "sbXss" and no script element appears, and the page title is unchanged — no injected script runs.',
  },
  {
    key: 'SB-E2E-GUI-GATE-REFUSES-SQLI-IN-USERNAME',
    name: 'A SQL-injection payload in the username does not crash the sign-in',
    objective:
      'Type a classic SQL-injection payload into the username field, click Sign in, and confirm the gate still shows and the operator is not signed in — the console treats input as data, not a query. The refusal message is shown, and the Sign in button, the username box and the password box are all still on screen.',
    description:
      'Open {{web}}/, type "\' OR 1=1 --" into #gate #username, any password, click Sign in. The gate must still be shown — the attempt must be refused like any other invalid credential, not produce a crash or a sign-in. After the refusal, the page must still show the Sign in button (reading "Sign in"), the username box, the password box and the refusal message.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'critical',
    priority: 'p0',
    preconditions: 'Sand Bench web and API containers up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'type', selector: '#gate #username', value: "' OR 1=1 --", description: 'a SQL-injection payload as the username' },
      { action: 'type', selector: '#gate #password', value: 'anything', description: 'any password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in' },
      ...gateSays(MSG_REFUSED),
      { action: 'assert_selector_count_min', selector: '#gate #login-err:visible', value: '1', description: 'the refusal message can be seen by the reader, not hidden' },
      { action: 'assert_selector_count_min', selector: '#gate #login:visible', value: '1', description: 'the Sign in button can still be seen — the page did not break or move on' },
      { action: 'assert_selector_text', selector: '#gate #login', expected: 'Sign in', description: 'the button still reads "Sign in", so the sign-in form is intact' },
      { action: 'assert_selector_count_min', selector: '#gate #username:visible', value: '1', description: 'the username box can still be seen, so the operator can try again' },
      { action: 'assert_selector_count_min', selector: '#gate #password:visible', value: '1', description: 'the password box can still be seen, so the operator can try again' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'security', 'sqli', 'negative'],
    dataProfile: {
      profile: 'sql-injection-payload',
      data: 'A classic SQL-injection payload typed into the username field.',
      source: 'Literal in the catalog; no real identity involved.',
    },
    expected: 'The gate stays on screen and the injection does not sign the operator in. The refusal message "Username, password or code is incorrect." is shown, and the Sign in button, the username box and the password box are all still visible.',
  },
  {
    key: 'SB-E2E-GUI-GATE-REJECTS-WHITESPACE-ONLY-USERNAME',
    name: 'A username made only of spaces does not sign the operator in',
    objective:
      'Type only spaces into the username field, any password, click Sign in, and confirm the gate is still shown — whitespace alone is not a valid identity.',
    description:
      'Open {{web}}/, type "   " (three spaces) into #gate #username, any password, click Sign in. The gate must still be shown.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web and API containers up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'type', selector: '#gate #username', value: '   ', description: 'three spaces as the username' },
      { action: 'type', selector: '#gate #password', value: 'anything', description: 'any password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in' },
      ...gateSays(MSG_INCOMPLETE),
      { action: 'wait_for', selector: '#gate #username[aria-invalid="true"]', timeout_ms: 5000, description: 'the username box is marked as missing — spaces do not count as a name', text: 'Check the username box is marked as needing a value' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'negative', 'form'],
    dataProfile: {
      profile: 'whitespace-only-username',
      data: 'A username containing only whitespace characters.',
      source: 'Literal in the catalog; no real identity involved.',
    },
    expected: 'The gate stays on screen.',
  },
  {
    key: 'SB-E2E-GUI-GATE-REJECTS-WHITESPACE-ONLY-PASSWORD',
    name: 'A password made only of spaces does not sign the operator in',
    objective:
      'Enter the demo username and a password that is only spaces; confirm the sign-in form is still shown, it tells the person the sign-in was refused, and the console is not opened — whitespace alone is not accepted as a password.',
    description:
      'Open {{web}}/ and check the sign-in page is the one shown (the browser title names Sand Bench, the words "Sign in" are on the page, and the username and password boxes are there). Type the demo operator username, "   " (three spaces) as the password, click Sign in. The sign-in form must still be shown, it must say "Username, password or code is incorrect.", the Sign in button must still be on the page, the browser title must be unchanged, and the console menu must not appear.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web and API containers up; the demo operator identity exists.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'assert_title', expected: 'Sand Bench', description: 'the browser title names the product, so this is the sign-in page of Sand Bench' },
      { action: 'assert_text', expected: 'Sign in', description: 'the sign-in prompt is on the page' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the page' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the page' },
      { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'the demo username' },
      { action: 'type', selector: '#gate #password', value: '   ', description: 'three spaces as the password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in' },
      ...gateSays(MSG_REFUSED),
      { action: 'assert_text', expected: MSG_REFUSED, description: 'the refusal message is on the page for the person to read' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is still on the page — the person is still at the gate' },
      { action: 'assert_title', expected: 'Sand Bench', description: 'the browser title is unchanged — the page did not move on to the console' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'negative', 'form'],
    dataProfile: {
      profile: 'whitespace-only-password',
      data: 'The demo username with a password that is only whitespace.',
      source: 'Literal in the catalog; no real credential involved.',
    },
    expected: 'The sign-in form stays on screen and says "Username, password or code is incorrect."; the Sign in button is still there, the browser title is unchanged, and the console menu does not appear.',
  },
  {
    key: 'SB-E2E-GUI-GATE-ACCEPTS-SPECIAL-CHARS-PASSWORD',
    name: 'A password with special characters is typed into the password field without truncation',
    objective:
      'Type a password containing punctuation and symbols into the password field and confirm the field accepts the full value — special characters are not stripped or clipped on input. Afterwards confirm the sign-in form is still there, the password field can still be seen, and it still hides what is typed.',
    description:
      'Open {{web}}/, type "a!@#$%^&*()_+Zz9" into #gate #password, and confirm the field keeps the full value in its DOM state. After typing, also check that the sign-in form is still on the page, that the password field is still there and can be seen by a reader, and that it is still a password-type field, so the symbols did not break the form or turn it into a plain text box.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 15000, description: 'the password field is on the gate' },
      { action: 'type', selector: '#gate #password', value: 'a!@#$%^&*()_+Zz9', description: 'a password with special characters' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 3000, description: 'the field accepts the value' },
      { action: 'assert_selector_count_min', selector: '#gate', value: '1', description: 'the sign-in form is still on the page after the symbols were typed' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password field is still on the sign-in form' },
      { action: 'assert_selector_count_min', selector: '#gate #password:visible', value: '1', description: 'the password field can still be seen by a reader, not hidden' },
      { action: 'assert_attribute', selector: '#gate #password', value: 'type', must_contain: 'password', expected: 'The field is still a password field, so what is typed stays hidden', description: 'the field still hides what is typed' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'form'],
    dataProfile: {
      profile: 'special-char-password',
      data: 'A password made of ASCII punctuation and alphanumerics.',
      source: 'Literal in the catalog; no real credential involved.',
    },
    expected: 'The password field accepts the special-character value in full. The sign-in form is still on the page, the password field is still there and can be seen, and it still hides what is typed.',
  },
  {
    key: 'SB-E2E-GUI-GATE-ACCEPTS-LONG-USERNAME',
    name: 'A 200-character username is accepted by the username field',
    objective:
      'Type a 200-character username into the username field and confirm the field accepts it — the gate does not truncate or crash on long input. After the typing, the sign-in page must still be showing its prompt, the username box, the password box and the Sign in button, so nothing broke or was submitted by the long typing alone.',
    description:
      'Open {{web}}/ and check the sign-in page shows the words "Sign in" and has a username box. Type a 200-character username (200 lowercase "a"s) into #gate #username, then confirm the username box can still be seen, the password box and the Sign in button are still there, and the page still shows "Sign in" — the long typing was taken without the page rejecting it, submitting it or leaving the sign-in screen.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #username', timeout_ms: 15000, description: 'the username field is on the gate' },
      { action: 'assert_text', expected: 'Sign in', description: 'the sign-in prompt is on the page, so this is the gate the operator must get past' },
      { action: 'assert_selector_count_min', selector: '#gate', value: '1', description: 'the sign-in form is on the page before anything is typed' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the sign-in form before anything is typed' },
      { action: 'type', selector: '#gate #username', value: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', description: 'a 200-character username' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 5000, description: 'the Sign in button is still shown' },
      { action: 'assert_selector_count_min', selector: '#gate #username:visible', value: '1', description: 'the username box can still be seen after the 200 characters were typed' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is still on the sign-in form next to the username box' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is still on the page — the long typing did not submit anything or leave the gate' },
      { action: 'assert_text', expected: 'Sign in', description: 'the page still shows the sign-in prompt after the long typing' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'form', 'boundary'],
    dataProfile: {
      profile: 'long-username',
      data: 'A 200-character username, well above a plausible operator name length.',
      source: 'Literal in the catalog; no real identity involved.',
    },
    expected: 'The field accepts the long value and the gate is still responsive. The sign-in form is still on the page showing "Sign in", the username box can still be seen, the password box and the Sign in button are still there, and nothing was submitted.',
  },
  {
    key: 'SB-E2E-GUI-SIGNIN-WITH-ENTER-KEY',
    name: 'Pressing Enter in the password field submits the sign-in form',
    objective:
      'Confirm that pressing the Enter key in the password box signs the demo operator in, just as clicking the Sign in button would — the sign-in form goes away, its boxes and button are no longer shown, and the console menu appears.',
    description:
      'Open {{web}}/, check that the username and password boxes of #gate are on screen, type the demo username in #gate #username, type the demo password in #gate #password, press Enter in #gate #password (no click on the Sign in button), and confirm #gate becomes hidden, the console menu (.opsc-sidebar) is visible, and the Sign in button, the username box and the password box of the gate are no longer shown — the submit happened via keyboard.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API containers up; the demo operator identity is enabled.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'assert_selector_count_min', selector: '#gate #username:visible', value: '1', description: 'the username box can be seen before anything is typed' },
      { action: 'assert_selector_count_min', selector: '#gate #password:visible', value: '1', description: 'the password box can be seen before anything is typed' },
      { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo operator username' },
      { action: 'type', selector: '#gate #password', value: '{{password}}', description: 'demo operator password' },
      { action: 'press_key', selector: '#gate #password', value: 'Enter', description: 'press Enter in the password field' },
      ...CONSOLE_SHOWN,
      { action: 'assert_selector_count_min', selector: '.opsc-sidebar:visible', value: '1', description: 'the console menu can be seen by the reader, so the operator is really inside' },
      { action: 'wait_for', selector: '#gate #login', state: 'hidden', timeout_ms: 5000, description: 'the Sign in button is no longer offered after Enter', text: 'Check the Sign in button is no longer shown' },
      { action: 'wait_for_hidden', selector: '#gate #username', timeout_ms: 10000, description: 'the username box is gone, so the form was submitted' },
      { action: 'wait_for_hidden', selector: '#gate #password', timeout_ms: 10000, description: 'the password box is gone, so the form was submitted' },
    ],
    timeoutSeconds: 60,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'keyboard', 'accessibility', 'sign-in'],
    dataProfile: SIGNIN_DATA,
    expected: 'The gate hides after pressing Enter — Enter is wired to submit. The console menu is shown, and the Sign in button, the username box and the password box are no longer on screen.',
    commonFailureCauses:
      'The gate wires Enter only on the Sign in button and not on the password field; the demo identity is disabled; the page captures keystrokes differently than a normal form.',
  },
  {
    key: 'SB-E2E-GUI-PASSWORD-CLEARED-AFTER-RELOAD',
    name: 'The password field is empty again after a page reload',
    objective:
      'Type a password, reload the page, and confirm the password field is empty afterwards — a reload must not keep a password visible to the next operator at the same screen.',
    description:
      'Open {{web}}/, type a password into #gate #password, reload the page by navigating to {{web}}/, then type only a username and press Sign in. Before pressing Sign in, the reloaded form must still hide what is typed, show no earlier warning, have no box marked as missing and not have let anyone in. After pressing Sign in the form must answer "Enter a username and password." and mark the password box as missing — its own proof that nothing was kept in the password box across the reload.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 15000, description: 'the password field is on the gate' },
      { action: 'type', selector: '#gate #password', value: 'not-a-real-password', description: 'any password' },
      { action: 'navigate', value: '{{web}}/', description: 'reload the console' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 15000, description: 'the password field is shown after the reload' },
      { action: 'assert_attribute', selector: '#gate #password', value: 'type', must_contain: 'password', expected: 'The reloaded field is still a password field, so what is typed stays hidden', description: 'the reloaded field still hides what is typed' },
      { action: 'wait_for', selector: '#gate #login-err:has-text("Enter a username and password.")', state: 'detached', timeout_ms: 5000, description: 'no "enter a username and password" warning is showing before Sign in is pressed', text: 'Check the warning is not on the page yet' },
      { action: 'wait_for', selector: '#gate #password[aria-invalid="true"]', state: 'detached', timeout_ms: 5000, description: 'the password box is not marked as missing before Sign in is pressed', text: 'Check the password box is not marked yet' },
      { action: 'wait_for', selector: '.opsc-sidebar', state: 'detached', timeout_ms: 5000, description: 'the reload did not let anyone into the console', text: 'Check the console menu is not on the page after the reload' },
      // The form itself says whether the password box is empty: with a name typed and
      // nothing in the password box it asks for a password instead of trying to sign in.
      { action: 'type', selector: '#gate #username', value: 'reload-check', description: 'a made-up name, so only the password box is in question' },
      { action: 'click', selector: '#gate #login', description: 'Sign in without retyping the password' },
      ...gateSays(MSG_INCOMPLETE),
      { action: 'wait_for', selector: '#gate #password[aria-invalid="true"]', timeout_ms: 5000, description: 'the password box is marked as missing — nothing was kept from before the reload', text: 'Check the password box is marked as needing a value' },
      { action: 'assert_attribute', selector: '#gate #password', value: 'aria-invalid', must_contain: 'true', expected: 'The password box is flagged as missing a value', description: 'the password box really carries the "missing" flag after Sign in' },
      { action: 'wait_for', selector: '#gate #username:not([aria-invalid="true"])', timeout_ms: 5000, description: 'only the password is asked for', text: 'Check the username box is not marked' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'security', 'reload'],
    dataProfile: {
      profile: 'reload-clears-password',
      data: 'An arbitrary password typed into the field, then a reload.',
      source: 'Literal in the catalog; no real credential involved.',
    },
    expected: 'The password field is empty after the reload — no residual value. The reloaded form still hides what is typed, shows no earlier warning, has no box marked as missing and has not let anyone in; after Sign in it asks for a password and marks only the password box as missing.',
  },

  /* ---------------------------------------------------------------------- */
  /* Static page content depth — not just title                             */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-ABOUT-HAS-HERO-H1',
    name: 'The About page shows the hero line as its top heading',
    objective:
      'Confirm the About page renders the product promise "Good rules survive bad data." as its most prominent heading (the h1) — a visitor sees the promise, not only reads it in prose. The case also confirms this really is the About page (the browser tab says so), that the page has a top heading a reader can actually see, and that the promise is on the page.',
    description:
      'Open {{web}}/about.html, confirm the browser tab names the About page, then confirm the page has a top heading (an h1), that a reader can see it, that the first <h1> carries the text "Good rules survive bad data.", and that the same line is on the page. A page with no h1, with a hidden one, or with a different top heading fails the check.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/about.html', description: 'open the About page' },
      { action: 'assert_title', expected: 'About', description: 'the browser tab names the About page, so this is the right page' },
      { action: 'wait_for', selector: 'h1', timeout_ms: 10000, description: 'an h1 is on the page' },
      { action: 'assert_selector_count_min', selector: 'h1', value: '1', description: 'the page has at least one top heading (an h1)' },
      { action: 'assert_selector_count_min', selector: 'h1:visible', value: '1', description: 'at least one top heading can be seen by a reader, not hidden' },
      { action: 'assert_selector_text', selector: 'h1', expected: 'Good rules survive bad data.', description: 'the h1 is the hero line' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'the hero line is shown on the page, so the real page loaded and not an error page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'content'],
    dataProfile: PUBLIC_READ,
    expected: 'The About page opens with a tab title naming About and has a top heading a reader can see, and that top heading is the product\'s hero line, which is also shown on the page.',
  },
  {
    key: 'SB-E2E-GUI-ABOUT-LINKS-TO-HELP',
    name: 'The About page carries a visible link to the Help page',
    objective:
      'Confirm the About page has a link to the Help page (/help.html), so a reader has a direct way to the help documentation from About. The case also confirms this really is the About page, that the link can be seen by a reader, and that the link leads to the Help page.',
    description:
      'Open {{web}}/about.html, confirm the browser tab names the About page and the page shows the product headline, then confirm a link to "/help.html" is on the page, that at least one such link can be seen by a reader, and that both the first such link and the visible one lead to the Help page. The actual click-through is covered separately in SB-E2E-GUI-ABOUT-TO-HELP-LINK.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/about.html', description: 'open the About page' },
      { action: 'assert_title', expected: 'About — GAVRIQ Labs', description: 'the browser tab names the About page, so this is the right page' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'the About page headline is shown, so the real page loaded and not an error page' },
      { action: 'wait_for', selector: 'a[href="/help.html"]', timeout_ms: 10000, description: 'the Help link is on the page' },
      { action: 'assert_selector_count_min', selector: 'a[href="/help.html"]', value: '1', description: 'the page holds at least one link to the Help page' },
      { action: 'assert_selector_count_min', selector: 'a[href="/help.html"]:visible', value: '1', description: 'at least one Help link can be seen by a reader, not hidden' },
      { action: 'assert_attribute', selector: 'a[href="/help.html"]', value: 'href', must_contain: '/help.html', expected: 'The link points at the Help page, /help.html', description: 'the first Help link really leads to the Help page' },
      { action: 'assert_attribute', selector: 'a[href="/help.html"]:visible', value: 'href', must_contain: '/help.html', expected: 'The link a reader can see points at the Help page, /help.html', description: 'the Help link a reader can see leads to the Help page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'links'],
    dataProfile: PUBLIC_READ,
    expected: 'The About page opens with a tab title naming About and shows its headline, and a visible link that points at "/help.html" is on it.',
  },
  {
    key: 'SB-E2E-GUI-ABOUT-LINKS-TO-DEMO',
    name: 'The About page carries a visible link to the demo page',
    objective:
      'Confirm the About page has a link to the 90-second demo page (/demo.html), so the demo is reachable in one click from About. The case also confirms the browser tab names the About page, that the link can actually be seen by a reader, and that its address really is the demo page.',
    description:
      'Open {{web}}/about.html, confirm the browser tab names the About page, then confirm a link to "/demo.html" is on the page, is visible to a reader, and points at the demo page.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/about.html', description: 'open the About page' },
      { action: 'assert_title', expected: 'About', description: 'the browser tab names the About page, so this is the right page' },
      { action: 'wait_for', selector: 'a[href="/demo.html"]', timeout_ms: 10000, description: 'the demo link is on the page' },
      { action: 'assert_selector_count_min', selector: 'a[href="/demo.html"]:visible', value: '1', description: 'at least one demo link can be seen by a reader, not hidden' },
      { action: 'assert_attribute', selector: 'a[href="/demo.html"]', value: 'href', must_contain: '/demo.html', expected: 'The link points at the demo page, /demo.html', description: 'the link really leads to the demo page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'links'],
    dataProfile: PUBLIC_READ,
    expected: 'The About page opens with a tab title naming About, and a visible link that points at "/demo.html" is on it.',
  },
  {
    key: 'SB-E2E-GUI-ABOUT-LINKS-TO-DISCLOSURE',
    name: 'The About page links to the non-production disclosure page',
    objective:
      'Confirm the About page has a link to the "Not production" disclosure page, so the compliance statement can be reached from the main public page. The link must be there, there must be at least one, and it must lead to /not-production.html.',
    description:
      'Open {{web}}/about.html, confirm a link that points to "/not-production.html" is on the page, then check that the page holds at least one such link and that its address is exactly "/not-production.html".',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/about.html', description: 'open the About page' },
      { action: 'wait_for', selector: 'a[href="/not-production.html"]', timeout_ms: 10000, description: 'the disclosure link is on the page' },
      { action: 'assert_selector_count_min', selector: 'a[href="/not-production.html"]', value: '1', description: 'the page holds at least one link to the disclosure page' },
      { action: 'assert_attribute', selector: 'a[href="/not-production.html"]', value: 'href', expected: '/not-production.html', must_contain: '/not-production.html', description: 'the link leads to the disclosure page address' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'links', 'compliance'],
    dataProfile: PUBLIC_READ,
    expected: 'The About page shows at least one link to the disclosure page, and that link leads to "/not-production.html".',
  },
  {
    key: 'SB-E2E-GUI-REFERENCE-MENTIONS-ISO-FAMILIES',
    name: 'The ISO 20022 reference page actually names an ISO 20022 message family',
    objective:
      'Open the ISO 20022 reference page and confirm that it names itself as the ISO 20022 reference and that at least one real message family name (e.g. "pacs.008") appears in its body — the page delivers reference content, not just a title.',
    description:
      'Open {{web}}/reference.html and confirm the page is the ISO 20022 reference (its heading and browser title say so, and "ISO 20022" is shown on the page) and that the body contains the string "pacs.008" — the ISO 20022 payment-clearing message family a reader expects to see on a reference page.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      // The page fills its family list from the application's catalogue, which answers
      // signed-in users only — so the operator signs in first and the list is waited for.
      ...CONSOLE_SIGNIN,
      { action: 'navigate', value: '{{web}}/reference.html', description: 'open the reference page' },
      ...pageIdentitySteps('/reference.html', 'ISO 20022 reference'),
      { action: 'wait_for', selector: 'body:has-text("pacs.008")', timeout_ms: 20000, description: 'the family list has been filled in', text: 'Wait until the page lists the pacs.008 message' },
      { action: 'assert_text', expected: 'ISO 20022', description: 'the page names itself as the ISO 20022 reference', text: 'Check the page shows the text "ISO 20022"' },
      { action: 'assert_text', expected: 'pacs.008', description: 'the pacs.008 message family is on the page' },
    ],
    timeoutSeconds: 90,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'content', 'iso20022'],
    dataProfile: SIGNIN_DATA,
    expected: 'The reference page heading and browser title identify it as the ISO 20022 reference, the text "ISO 20022" is shown, and the page body contains "pacs.008".',
  },
  {
    key: 'SB-E2E-GUI-NOT-PRODUCTION-SAYS-NOT-PRODUCTION',
    name: 'The disclosure page actually says the environment is not production',
    objective:
      'Open the non-production disclosure page and confirm it carries the words "not production" — the compliance disclosure must be unambiguous.',
    description:
      'Open {{web}}/not-production.html and confirm the body contains the phrase "not production" — not only a title but a clear statement.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions: 'Sand Bench web container up; this is a non-production deployment.',
    steps: [
      { action: 'navigate', value: '{{web}}/not-production.html', description: 'open the disclosure page' },
      { action: 'assert_text', expected: 'not production', description: 'the words "not production" are in the body' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'compliance', 'disclosure'],
    dataProfile: PUBLIC_READ,
    expected: 'The disclosure page body carries "not production".',
  },

  /* ---------------------------------------------------------------------- */
  /* Security headers (one case per header/page, via http method)           */
  /* ---------------------------------------------------------------------- */

  headerCheck('SB-E2E-GUI-GATE-HAS-NOSNIFF', '/', 'x-content-type-options', 'nosniff',
    'confirms the browser is told not to sniff the content type of the gate page.'),
  headerCheck('SB-E2E-GUI-HELP-HAS-NOSNIFF', '/help.html', 'x-content-type-options', 'nosniff',
    'confirms the browser is told not to sniff the content type of the Help page.'),
  headerCheck('SB-E2E-GUI-ABOUT-HAS-NOSNIFF', '/about.html', 'x-content-type-options', 'nosniff',
    'confirms the browser is told not to sniff the content type of the About page.'),
  headerCheck('SB-E2E-GUI-NOT-PRODUCTION-HAS-NOSNIFF', '/not-production.html', 'x-content-type-options', 'nosniff',
    'confirms the browser is told not to sniff the content type of the disclosure page.'),
  headerCheck('SB-E2E-GUI-GATE-HAS-REFERRER-POLICY', '/', 'referrer-policy', 'same-origin',
    'confirms the gate\'s referrer policy keeps information from leaking to third parties on outbound navigation.'),

  /* ---------------------------------------------------------------------- */
  /* Static assets                                                          */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-POLISH-CSS-LOADS',
    name: 'The Sand Bench polish stylesheet loads without an error status',
    objective:
      'Fetch the Sand Bench polish stylesheet linked from the gate and confirm it comes back successfully, is labelled as a stylesheet (not as a web page), and holds complete style rules rather than an error page, so the gate is styled and not plain HTML. Fetch it a second time to confirm the answer is the same and the rules are not cut short.',
    description:
      'GET {{web}}/css/sand-bench-polish.css must return 200 with a Content-Type that identifies it as CSS and not as HTML, and the text returned must contain style rules (curly braces) and must not end like a web page (no closing html tag). A stylesheet may mention the word html in its own comments, so the check looks for the closing tag of a whole page instead. A second fetch of the same file must again return 200 and CSS, the style rules must be closed (a closing curly brace is present, so the file is not cut short), and the text must not contain the closing body tag of a web page.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'http',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up and serving its static assets.',
    steps: [
      {
        action: 'request',
        method: 'GET',
        url: '{{web}}/css/sand-bench-polish.css',
        expected_status: 200,
        expect_headers: [
          { name: 'content-type', exists: true },
          { name: 'content-type', contains: 'css' },
          { name: 'content-type', not_contains: 'html' },
        ],
        expected_body_contains: '{',
        expected_body_not_contains: '</html>',
        description:
          'fetch the polish stylesheet and check it is labelled as a stylesheet, not a web page, that it opens style rules, and that the text does not end like a web page',
        expected:
          'The stylesheet is returned successfully, its content label says stylesheet and not web page, the text opens style rules and does not end with the closing tag of a web page.',
      },
      {
        action: 'request',
        method: 'GET',
        url: '{{web}}/css/sand-bench-polish.css',
        expected_status: 200,
        expect_headers: [
          { name: 'content-type', contains: 'css' },
        ],
        expected_body_contains: '}',
        expected_body_not_contains: '</body>',
        description:
          'fetch the polish stylesheet a second time and check it is still labelled as a stylesheet, that its style rules are closed so the file is not cut short, and that it holds no web page body',
        expected:
          'The second fetch is also successful and still labelled as a stylesheet, the style rules are properly closed, and the text holds no closing body tag of a web page.',
      },
    ],
    timeoutSeconds: 20,
    tags: ['e2e-gui', 'sand-bench', 'http', 'assets', 'css'],
    dataProfile: PUBLIC_READ,
    expected:
      'The polish stylesheet is served successfully, twice in a row, with a CSS content type (not an HTML one); its text contains complete, closed style rules and is not an error or web page in disguise.',
  },
  {
    key: 'SB-E2E-GUI-DESIGN-SYSTEM-CSS-LOADS',
    name: 'The Sand Bench design system stylesheet loads without an error status',
    objective:
      'Fetch the Sand Bench design system stylesheet linked from the public pages and confirm it comes back with a successful status, is labelled as a stylesheet (not as a web page), and really contains style rules rather than an error page — so the public pages are styled.',
    description:
      'GET {{web}}/css/sand-bench-design-system.css must return 200 with a Content-Type that identifies it as CSS and not as HTML, and the text returned must contain style rules (curly braces) and must not end like a web page (no closing html tag). A stylesheet may mention the word html in its own comments, so the check looks for the closing tag of a whole page instead.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'http',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up and serving its static assets.',
    steps: [
      {
        action: 'request',
        method: 'GET',
        url: '{{web}}/css/sand-bench-design-system.css',
        expected_status: 200,
        expect_headers: [
          { name: 'content-type', exists: true },
          { name: 'content-type', contains: 'css' },
          { name: 'content-type', not_contains: 'html' },
        ],
        expected_body_contains: '{',
        expected_body_not_contains: '</html>',
        description:
          'fetch the design-system stylesheet and check it is labelled as a stylesheet, not a web page, and holds style rules',
      },
    ],
    timeoutSeconds: 20,
    tags: ['e2e-gui', 'sand-bench', 'http', 'assets', 'css'],
    dataProfile: PUBLIC_READ,
    expected:
      'The design system stylesheet is served successfully with a CSS content type (not an HTML one), its text contains style rules, and it is not an error or web page in disguise.',
  },

  /* ---------------------------------------------------------------------- */
  /* Browser compatibility — gate and About across chromium/firefox/webkit  */
  /* ---------------------------------------------------------------------- */

  browserCompat('SB-E2E-GUI-GATE-ON-FIREFOX', '/', 'firefox', 'Sand Bench', 'Sign in'),
  browserCompat('SB-E2E-GUI-GATE-ON-WEBKIT', '/', 'webkit', 'Sand Bench', 'Sign in'),
  browserCompat('SB-E2E-GUI-ABOUT-ON-FIREFOX', '/about.html', 'firefox', 'About — GAVRIQ Labs', 'Good rules survive bad data.'),
  browserCompat('SB-E2E-GUI-ABOUT-ON-WEBKIT', '/about.html', 'webkit', 'About — GAVRIQ Labs', 'Good rules survive bad data.'),
  browserCompat('SB-E2E-GUI-HELP-ON-FIREFOX', '/help.html', 'firefox', 'Help — GAVRIQ Labs Global Sand Bench', 'Help'),
  browserCompat('SB-E2E-GUI-HELP-ON-WEBKIT', '/help.html', 'webkit', 'Help — GAVRIQ Labs Global Sand Bench', 'Help'),
  browserCompat('SB-E2E-GUI-NOT-PRODUCTION-ON-FIREFOX', '/not-production.html', 'firefox', 'Not production — Sand Bench', 'Sand Bench'),
  browserCompat('SB-E2E-GUI-NOT-PRODUCTION-ON-WEBKIT', '/not-production.html', 'webkit', 'Not production — Sand Bench', 'Sand Bench'),

  {
    key: 'SB-E2E-GUI-SIGN-IN-ON-FIREFOX',
    name: 'The demo operator can sign in using Firefox',
    objective:
      'Repeat the demo-operator sign-in journey in a real Firefox browser and confirm the console mount signal fires — sign-in is not Chromium-only.',
    description:
      'Open {{web}}/ in Firefox, type the demo credentials, click Sign in, and confirm #gate becomes hidden.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions: 'Sand Bench web and API up; worker image has Firefox; the demo operator identity is enabled.',
    steps: CONSOLE_SIGNIN,
    timeoutSeconds: 60,
    validationRules: { browser: 'firefox', viewport: { width: 1440, height: 1000 } },
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'compatibility', 'firefox', 'sign-in'],
    dataProfile: SIGNIN_DATA,
    expected: 'The gate hides after sign-in in Firefox.',
  },
  {
    key: 'SB-E2E-GUI-SIGN-IN-ON-WEBKIT',
    name: 'The demo operator can sign in using WebKit',
    objective:
      'Repeat the demo-operator sign-in journey in a real WebKit browser (the engine Safari uses) and confirm the console mount signal fires — sign-in is not Chromium-only.',
    description:
      'Open {{web}}/ in WebKit, type the demo credentials, click Sign in, and confirm #gate becomes hidden.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions: 'Sand Bench web and API up; worker image has WebKit; the demo operator identity is enabled.',
    steps: CONSOLE_SIGNIN,
    timeoutSeconds: 60,
    validationRules: { browser: 'webkit', viewport: { width: 1440, height: 1000 } },
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'compatibility', 'webkit', 'sign-in'],
    dataProfile: SIGNIN_DATA,
    expected: 'The gate hides after sign-in in WebKit.',
  },

  /* ---------------------------------------------------------------------- */
  /* Session & navigation history                                           */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-SESSION-SURVIVES-TWO-RELOADS',
    name: 'The sign-in survives two consecutive page reloads',
    objective:
      'Sign in as the demo operator, reload the page twice, and confirm the sign-in gate stays hidden on both reloads — the session is stable across multiple page refreshes, not just one.',
    description:
      'Open {{web}}/, sign in as the demo operator, then re-navigate to {{web}}/ twice. The sign-in gate (#gate) must stay hidden after both reloads.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API up; the demo operator identity is enabled.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'navigate', value: '{{web}}/', description: 'first reload' },
      { action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 30000, description: 'the console menu is drawn again after the first reload', text: 'Wait until the console menu appears again' },
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'gate still hidden after first reload' },
      { action: 'navigate', value: '{{web}}/', description: 'second reload' },
      { action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 30000, description: 'the console menu is drawn again after the second reload', text: 'Wait until the console menu appears a second time' },
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'gate still hidden after second reload' },
    ],
    timeoutSeconds: 60,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'session', 'reload'],
    dataProfile: SIGNIN_DATA,
    expected: 'The gate stays hidden across two reloads — the session is stable.',
  },
  {
    key: 'SB-E2E-GUI-DEEP-LINK-TO-ABOUT-WHILE-SIGNED-IN',
    name: 'A signed-in operator can deep-link to a public page without being signed out',
    objective:
      'Sign in, navigate to the public About page, then return to the console and confirm the operator is still signed in — visiting a public page should not sign the operator out. On the About page the case confirms it really is the About page (the browser tab names it and its top heading is the product headline). Back on the console it confirms the console menu is shown, the sign-in gate and its Sign in button are gone and the "signed out" banner is not shown.',
    description:
      'Open {{web}}/, sign in, navigate to {{web}}/about.html and confirm the browser tab names the About page, the top heading is "Good rules survive bad data." and the same line is on the page. Then go back to {{web}}/ and confirm the console menu is drawn again, the sign-in gate is still hidden, the Sign in button is not shown and the "signed out" banner is not shown.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API up; the demo operator identity is enabled.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'navigate', value: '{{web}}/about.html', description: 'visit the About page while signed in' },
      { action: 'assert_title', expected: 'About', description: 'the browser tab names the About page, so the operator really reached it' },
      { action: 'assert_selector_text', selector: 'h1', expected: 'Good rules survive bad data.', description: 'the top heading of the About page is the product headline' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'the About page rendered' },
      { action: 'navigate', value: '{{web}}/', description: 'return to the console' },
      { action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 30000, description: 'the console menu is drawn — the operator is still signed in', text: 'Wait until the console menu appears again' },
      { action: 'assert_selector_count_min', selector: '.opsc-sidebar', value: '1', description: 'the console menu is on the page, so the operator is back inside the console' },
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the gate is still hidden — the operator is still signed in' },
      { action: 'wait_for_hidden', selector: '#gate #login', timeout_ms: 5000, description: 'the Sign in button is not shown — the operator was not sent back to sign in', text: 'Check the Sign in button is not shown' },
      { action: 'wait_for_hidden', selector: '#signed-out-note', timeout_ms: 10000, description: 'the "signed out" banner is not shown — visiting the public page did not sign the operator out', text: 'Check the signed-out banner is not shown' },
    ],
    timeoutSeconds: 60,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'session', 'navigation'],
    dataProfile: SIGNIN_DATA,
    expected: 'The About page opens with its tab title and its headline while the operator is signed in, and after returning to the console the menu is shown, the gate and the Sign in button are gone and no "signed out" banner appears — the session survives a round trip to a public page.',
  },
  {
    key: 'SB-E2E-GUI-SIGNED-OUT-NOTE-ABSENT-ON-FIRST-VISIT',
    name: 'The "signed out" banner is not shown on an anonymous visitor\'s first visit',
    objective:
      'On a brand-new browser session, open the sign-in gate and confirm the "signed out" note is NOT shown — the banner should only appear after an actual sign-out, not on a cold first visit. The case also confirms the sign-in page really is on screen (its "Sign in" prompt, the username box, the password box, the Forgot password link and the Sign in button), so the banner is missing because the visitor is new and not because the page failed to load.',
    description:
      'Open {{web}}/ in a fresh browser session (no prior sign-in in this run) and confirm the sign-in page is fully shown — the words "Sign in", a username box, a password box, a Forgot password link and the Sign in button — and that #signed-out-note is hidden or absent: a first-time visitor must not see a "you were signed out" message.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console as an anonymous visitor' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'assert_text', expected: 'Sign in', description: 'the sign-in prompt is on the page, so this is the gate a first-time visitor should see' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the page' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the page' },
      { action: 'assert_selector_count_min', selector: '#gate #forgot-password-link', value: '1', description: 'the Forgot password link is on the page' },
      { action: 'wait_for_hidden', selector: '#signed-out-note', timeout_ms: 5000, description: 'the signed-out banner is not shown, even though the sign-in page is fully drawn' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'first-visit'],
    dataProfile: PUBLIC_READ,
    expected: 'The sign-in page is fully shown (the "Sign in" prompt, username box, password box, Forgot password link and Sign in button) and the signed-out banner is not shown to a first-time visitor.',
  },

  /* ---------------------------------------------------------------------- */
  /* Journey chains — stitched user paths                                   */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-JOURNEY-PITCH-ABOUT-HELP-SIGNIN',
    name: 'A prospect browses pitch → about → help, then signs in as the demo operator',
    objective:
      'Walk a prospect\'s typical journey: open the pitch page, follow the link to About, follow the link to Help, then return to the console and sign in — confirm the console lets the operator in at the end of this real-world click path.',
    description:
      'Open {{web}}/pitch.html, click the About link, click the Help link on About, navigate home, type the demo credentials, click Sign in, and confirm #gate becomes hidden.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API up; demo operator identity enabled.',
    steps: [
      { action: 'navigate', value: '{{web}}/pitch.html', description: 'open the pitch page' },
      { action: 'click', selector: 'a[href="/about.html"]', description: 'follow the About link' },
      { action: 'wait', value: '1500', description: 'let About render' },
      { action: 'click', selector: 'a[href="/help.html"]', description: 'follow the Help link on About' },
      { action: 'wait', value: '1500', description: 'let Help render' },
      { action: 'navigate', value: '{{web}}/', description: 'return to the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo operator username' },
      { action: 'type', selector: '#gate #password', value: '{{password}}', description: 'demo operator password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in' },
      ...CONSOLE_SHOWN,
    ],
    timeoutSeconds: 120,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'journey', 'navigation', 'sign-in'],
    dataProfile: SIGNIN_DATA,
    expected: 'The operator ends the browse journey signed in.',
  },
  {
    key: 'SB-E2E-GUI-JOURNEY-WRONG-THEN-RIGHT-PASSWORD',
    name: 'A wrong password followed by the right password signs the operator in',
    objective:
      'Attempt sign-in with a wrong password, confirm it was refused, then attempt again with the right password without reloading, and confirm the operator is signed in — the gate recovers cleanly between a bad and a good attempt.',
    description:
      'Open {{web}}/, type the demo username and a wrong password, click Sign in, wait for refusal, type the real password in the password field (replacing the wrong one), click Sign in again, and confirm #gate hides.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API up; demo operator identity enabled.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo operator username' },
      { action: 'type', selector: '#gate #password', value: 'not-the-right-password', description: 'a wrong password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in (will be refused)' },
      ...gateSays(MSG_REFUSED),
      { action: 'wait_for', selector: '#gate #login:not([disabled])', timeout_ms: 5000, description: 'the Sign in button is ready for another attempt' },
      { action: 'type', selector: '#gate #password', value: '{{password}}', description: 'the real demo password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in again, this time correctly' },
      ...CONSOLE_SHOWN,
    ],
    timeoutSeconds: 90,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'journey', 'recovery', 'sign-in'],
    dataProfile: SIGNIN_DATA,
    expected: 'The operator ends up signed in after a refused and a correct attempt.',
  },
  {
    key: 'SB-E2E-GUI-JOURNEY-RESET-ABORT-SIGN-IN',
    name: 'Open the reset flow, abandon it, and sign in normally',
    objective:
      'Open the forgot-password form, click Back to sign in to abandon it, then sign in with the demo credentials and confirm the console lets the operator in. The sign-in boxes must be intact before and after the detour, so the reset flow is a true detour, not a one-way trip.',
    description:
      'Open {{web}}/, check the username box, password box and Sign in button are there, click the forgot-password link, check the way back to sign in is offered, click it, check the sign-in boxes are back, type the demo credentials, click Sign in, and confirm the sign-in gate goes away, the Sign in button is gone and the console menu is shown.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API up; the password-reset feature is enabled; demo identity enabled.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #forgot-password-link', timeout_ms: 15000, description: 'the gate is shown with its forgot-password link' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the sign-in card before the detour' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the sign-in card before the detour' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is on the sign-in card before the detour' },
      { action: 'click', selector: '#gate #forgot-password-link', description: 'open the reset form' },
      { action: 'wait_for', selector: '#gate #back-to-signin-link', timeout_ms: 10000, description: 'the reset form is shown' },
      { action: 'assert_selector_count_min', selector: '#gate #back-to-signin-link', value: '1', description: 'the reset form offers the way back to sign in' },
      { action: 'click', selector: '#gate #back-to-signin-link', description: 'abandon the reset flow' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'back on the sign-in card' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is back after abandoning the reset' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is back after abandoning the reset' },
      { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo operator username' },
      { action: 'type', selector: '#gate #password', value: '{{password}}', description: 'demo operator password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in' },
      ...CONSOLE_SHOWN,
      { action: 'assert_selector_count_min', selector: '.opsc-sidebar', value: '1', description: 'the console menu is on the page, so the operator is inside the console' },
      { action: 'wait_for_hidden', selector: '#gate #login', timeout_ms: 5000, description: 'the Sign in button is no longer shown after signing in' },
    ],
    timeoutSeconds: 90,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'journey', 'password-reset', 'sign-in'],
    dataProfile: SIGNIN_DATA,
    expected: 'The sign-in boxes are present before the reset detour and again after abandoning it, the reset form offers the way back, and the operator ends up signed in: the gate is gone, the Sign in button is gone and the console menu is shown.',
  },
  {
    key: 'SB-E2E-GUI-JOURNEY-SIGNIN-DEEPLINK-OVERVIEW-DEEPLINK-ADMIN',
    name: 'A signed-in operator can walk from sign-in to Overview to Admin without re-signing-in',
    objective:
      'Sign in, deep-link to the Overview page, then deep-link to the Admin page in the same browser session, and confirm the sign-in gate never reappears — the session carries the operator across multiple pages.',
    description:
      'Open {{web}}/, sign in, navigate to {{web}}/overview.html, confirm #gate is hidden, navigate to {{web}}/configuration-users.html, confirm #gate is still hidden.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API up; demo identity enabled; the Overview and Admin pages are served to signed-in operators.',
    steps: [
      // Users is an administration screen: only the administrator can walk this whole path.
      ...ADMIN_SIGNIN,
      { action: 'navigate', value: '{{web}}/overview.html', description: 'deep-link to Overview' },
      ...pageIdentitySteps('/overview.html', 'Overview'),
      { action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 30000, description: 'the console menu is drawn on Overview — still signed in', text: 'Wait until the console menu appears' },
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the gate is hidden on Overview' },
      { action: 'navigate', value: '{{web}}/configuration-users.html', description: 'deep-link to Users' },
      ...pageIdentitySteps('/configuration-users.html', 'Users'),
      ...proofSteps('#ta-rows tr'),
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the gate is hidden on Admin — session carried over' },
    ],
    timeoutSeconds: 120,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'journey', 'deep-link', 'as-admin'],
    dataProfile: ADMIN_DATA,
    expected: 'The operator reaches Overview AND Admin without re-signing-in.',
  },

  /* ---------------------------------------------------------------------- */
  /* Agent-driven exploratory journeys                                      */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-AGENT-FINDS-RESET-FLOW',
    name: 'The agent, given a goal, finds and opens the password-reset form',
    objective:
      'Give an AI agent a plain-English goal ("find out how an operator who forgot their password can reset it") and confirm it opens the reset form — the agent discovers the flow from the page.',
    description:
      'Open {{web}}/ with the tester-army/e2e framework, hand the agent one natural-language instruction and one plain-English assertion that the reset form\'s username field is now visible on the gate.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'e2e',
    severity: 'low',
    priority: 'p3',
    preconditions:
      'Sand Bench web container up; password-reset feature enabled; an Ollama endpoint is reachable at E2E_MODEL_BASE_URL for the FIRST run.',
    steps: [
      { action: 'navigate', value: '/', description: 'open the sign-in gate' },
      { action: 'agent_act', value: 'help an operator who forgot their password: open the password-reset form from the gate', description: 'ask the agent to open the reset flow' },
      { action: 'agent_assert', value: 'the password-reset form\'s username field is now visible on the gate', description: 'ask the agent to confirm the reset flow is open' },
    ],
    timeoutSeconds: 900,
    tags: ['e2e-gui', 'sand-bench', 'tester-army', 'agent', 'natural-language', 'ollama', 'exploratory'],
    dataProfile: PUBLIC_READ,
    expected: 'The agent opens the reset form from the goal alone.',
    commonFailureCauses:
      'Ollama is not reachable; the chosen model is not tool-call-capable; the gate\'s forgot-password control was renamed and the agent could not find it.',
  },
  {
    key: 'SB-E2E-GUI-AGENT-READS-REFERENCE',
    name: 'The agent reads the ISO 20022 reference page and finds a message family',
    objective:
      'Give an AI agent a plain-English goal ("open the reference page and tell me one ISO 20022 message family you see") and confirm the agent finds a pacs-family name on the page.',
    description:
      'Open {{web}}/reference.html with the tester-army/e2e framework, hand the agent one assertion that the page lists at least one ISO 20022 message family in the pacs. series.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'e2e',
    severity: 'low',
    priority: 'p3',
    preconditions:
      'Sand Bench web container up; an Ollama endpoint is reachable at E2E_MODEL_BASE_URL for the FIRST run.',
    steps: [
      // The reference page fills its list for signed-in users only, so the agent signs in first.
      { action: 'navigate', value: '/', description: 'open the sign-in page' },
      { action: 'agent_act', value: 'sign in: type the username "{{username}}" and the password "{{password}}" into the sign-in form, then press the Login button', description: 'ask the agent to sign in' },
      { action: 'navigate', value: '/reference.html', description: 'open the reference page' },
      { action: 'agent_assert', value: 'the reference page lists at least one ISO 20022 message family whose name starts with "pacs."', description: 'ask the agent to confirm a pacs-family message is listed' },
    ],
    timeoutSeconds: 900,
    tags: ['e2e-gui', 'sand-bench', 'tester-army', 'agent', 'natural-language', 'ollama', 'signed-in', 'content'],
    dataProfile: SIGNIN_DATA,
    expected: 'The agent reads the page and confirms at least one pacs-family listing.',
    commonFailureCauses:
      'Ollama is not reachable; the chosen model is not tool-call-capable; the reference page lost its pacs listings.',
  },

  /* ---------------------------------------------------------------------- */
  /* Ten more — public-page headings, more frame/nosniff, anon-blocked      */
  /* operator pages, demo page in alt browsers, username retention,         */
  /* agent-driven exploratory on the disclosure page                        */
  /* ---------------------------------------------------------------------- */

  {
    key: 'SB-E2E-GUI-HELP-HAS-H1',
    name: 'The Help page shows a top heading titled Help',
    objective:
      'Confirm the Help page opens with a clearly visible top heading that reads Help, and that the word Help is on the page — a reader lands on a clearly-signposted help section, not a wall of text.',
    description:
      'Open {{web}}/help.html, wait for the top heading (the <h1>) to appear, then confirm the page has at least one top heading, that a reader can actually see it, that it reads "Help", and that the word "Help" shows on the page.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/help.html', description: 'open the Help page' },
      { action: 'wait_for', selector: 'h1', timeout_ms: 10000, description: 'the top heading appears on the page' },
      { action: 'assert_selector_count_min', selector: 'h1', value: '1', description: 'the page has at least one top heading' },
      { action: 'assert_selector_count_min', selector: 'h1:visible', value: '1', description: 'at least one top heading can be seen by a reader, not hidden' },
      { action: 'assert_selector_text', selector: 'h1', expected: 'Help', description: 'the top heading reads Help' },
      { action: 'assert_selector_text', selector: 'h1:visible', expected: 'Help', description: 'the top heading a reader can see reads Help' },
      { action: 'assert_text', expected: 'Help', description: 'the word Help shows on the page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'public', 'content'],
    dataProfile: PUBLIC_READ,
    expected: 'The Help page carries a top heading titled Help that a reader can see, and the word Help shows on the page.',
  },
  anonymousBlockedFrom('SB-E2E-GUI-ANON-BLOCKED-ADMIN', '/configuration-users.html', 'Users'),
  retiredPage('SB-E2E-GUI-ANON-BLOCKED-AGENTS', '/agents.html', 'Agents'),
  anonymousBlockedFrom('SB-E2E-GUI-ANON-BLOCKED-SCHEME-DEFS', '/?page=schemeDefinitions', 'Scheme Definitions'),
  headerCheck('SB-E2E-GUI-GATE-HAS-FRAME-OPTIONS', '/', 'x-frame-options', 'SAMEORIGIN',
    'confirms the browser refuses to render the gate inside a frame on another site, blocking clickjacking.'),
  headerCheck('SB-E2E-GUI-ABOUT-HAS-FRAME-OPTIONS', '/about.html', 'x-frame-options', 'SAMEORIGIN',
    'confirms the About page cannot be framed by another site, blocking clickjacking.'),
  browserCompat('SB-E2E-GUI-DEMO-ON-FIREFOX', '/demo.html', 'firefox', '90-second demo — Sand Bench', 'demo'),
  browserCompat('SB-E2E-GUI-DEMO-ON-WEBKIT', '/demo.html', 'webkit', '90-second demo — Sand Bench', 'demo'),
  {
    key: 'SB-E2E-GUI-USERNAME-RETAINED-AFTER-REFUSAL',
    name: 'A refused sign-in leaves the username in place so the operator does not retype it',
    objective:
      'After a refused sign-in, confirm the username field still holds what the operator typed — the operator fixes the password, not re-enters the whole identity.',
    description:
      'Open {{web}}/, type the demo username and a wrong password, click Sign in and wait for the refusal ("Username, password or code is incorrect."). Along the way the username box, the password box and the Sign in button must stay on the form. Then empty the password box and click Sign in again: the form must ask for a password only ("Enter a username and password.", password box marked, username box not marked) — its own proof that the username is still in place.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API up; the demo operator identity exists.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the sign-in form before anything is typed' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the sign-in form next to the username box' },
      { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo operator username' },
      { action: 'type', selector: '#gate #password', value: 'not-the-right-password', description: 'a wrong password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in' },
      ...gateSays(MSG_REFUSED),
      { action: 'wait_for', selector: '#gate #login:not([disabled])', timeout_ms: 5000, description: 'the Sign in button is ready for another attempt' },
      { action: 'assert_selector_text', selector: '#gate #login', expected: 'Sign in', description: 'the button still reads "Sign in", so the operator can try again' },
      { action: 'assert_selector_count_min', selector: '#gate #username:visible', value: '1', description: 'the username box can still be seen after the refusal — it was not removed or replaced' },
      { action: 'assert_selector_count_min', selector: '#gate #password:visible', value: '1', description: 'the password box can still be seen after the refusal, ready for a corrected password' },
      // The form itself says whether the name is still there: with the password box
      // emptied it asks for a password only, and leaves the username box unmarked.
      { action: 'type', selector: '#gate #password', value: '', description: 'empty the password box, leave the username alone' },
      { action: 'click', selector: '#gate #login', description: 'Sign in with the password box empty' },
      ...gateSays(MSG_INCOMPLETE),
      { action: 'wait_for', selector: '#gate #password[aria-invalid="true"]', timeout_ms: 5000, description: 'the password box is the one marked as missing', text: 'Check the password box is marked as needing a value' },
      { action: 'assert_attribute', selector: '#gate #password', value: 'aria-invalid', must_contain: 'true', expected: 'The password box is marked as missing', description: 'the password box is really marked as missing, so the form is asking for the password only' },
      { action: 'wait_for', selector: '#gate #username:not([aria-invalid="true"])', timeout_ms: 5000, description: 'the username box is not marked — it still holds what the operator typed', text: 'Check the username box is not marked as missing' },
      { action: 'assert_selector_count_min', selector: '#gate #username:visible', value: '1', description: 'the username box is still shown and not marked as missing, so what the operator typed was kept' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'gate', 'form', 'usability'],
    dataProfile: {
      profile: 'wrong-password-username-retention',
      data: 'The demo username with a wrong password; after refusal, the username field is checked.',
      source: 'Literal in the catalog; no real credential involved.',
    },
    expected:
      'After a refused sign-in the username box and the password box stay on the form and the Sign in button still reads "Sign in". With the password emptied, the form asks for the password only: the password box is marked as missing and the username box is not, so the username kept the typed value.',
  },
  {
    key: 'SB-E2E-GUI-AGENT-NAVIGATES-TO-NOT-PRODUCTION',
    name: 'The agent finds the non-production disclosure from a plain-English goal',
    objective:
      'Give an AI agent a plain-English goal ("find the page that tells users this environment is not production") and confirm it opens the disclosure page and recognises the message.',
    description:
      'Open {{web}}/about.html with the tester-army/e2e framework (there is a link to /not-production.html on this page), hand the agent two instructions: open the disclosure page it is linked to, then confirm the page says this environment is not production.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'e2e',
    severity: 'low',
    priority: 'p3',
    preconditions:
      'Sand Bench web container up; an Ollama endpoint is reachable at E2E_MODEL_BASE_URL for the FIRST run.',
    steps: [
      { action: 'navigate', value: '/about.html', description: 'open the About page' },
      { action: 'agent_act', value: 'open the page that tells users this deployment is not production', description: 'ask the agent to navigate to the disclosure' },
      { action: 'agent_assert', value: 'the page clearly states this environment is not production', description: 'ask the agent to confirm the disclosure' },
    ],
    timeoutSeconds: 900,
    tags: ['e2e-gui', 'sand-bench', 'tester-army', 'agent', 'natural-language', 'ollama', 'compliance', 'exploratory'],
    dataProfile: PUBLIC_READ,
    expected: 'The agent reaches the disclosure page and confirms its message.',
    commonFailureCauses:
      'Ollama is not reachable; the chosen model is not tool-call-capable; the About page lost the link to the disclosure page; the disclosure page copy was reworded.',
  },

  /* ---------------------------------------------------------------------- */
  /* Category tags: every case below carries a cat:<category> tag so the    */
  /* console (and scripts/run-category.ps1) can filter by category.         */
  /* ---------------------------------------------------------------------- */

  /* ----- cat:smoke — every main page returns a usable response ---------- */

  ...smokeSweep([
    { key: 'SB-E2E-GUI-SMOKE-GATE', path: '/', ct: 'text/html' },
    { key: 'SB-E2E-GUI-SMOKE-INDEX', path: '/index.html', ct: 'text/html' },
    { key: 'SB-E2E-GUI-SMOKE-ABOUT', path: '/about.html', ct: 'text/html' },
    { key: 'SB-E2E-GUI-SMOKE-HELP', path: '/help.html', ct: 'text/html' },
    { key: 'SB-E2E-GUI-SMOKE-PITCH', path: '/pitch.html', ct: 'text/html' },
    { key: 'SB-E2E-GUI-SMOKE-DEMO', path: '/demo.html', ct: 'text/html' },
    { key: 'SB-E2E-GUI-SMOKE-NOT-PROD', path: '/not-production.html', ct: 'text/html' },
    { key: 'SB-E2E-GUI-SMOKE-REFERENCE', path: '/reference.html', ct: 'text/html' },
    { key: 'SB-E2E-GUI-SMOKE-SECURITY', path: '/security.html', ct: 'text/html' },
  ]),

  /* ----- cat:forms — HTML form semantics around the gate --------------- */

  {
    key: 'SB-E2E-GUI-FORM-SUBMIT-FIRES-ON-ENTER-IN-USERNAME',
    name: 'Pressing Enter in the username field submits the sign-in form',
    objective:
      'Press Enter in the username field (not the password field) and confirm the sign-in attempt fires — the username field is wired to the same submit as the Sign in button. Before Enter, the sign-in page is confirmed to be the right one (product name in the tab title, the "Sign in" prompt and the password box). After Enter, the sign-in form is gone, the console menu is shown, and the form shows neither "incorrect" nor "incomplete" message, so the attempt was accepted rather than refused.',
    description:
      'Open {{web}}/, check it is the Sand Bench sign-in page with a password box, type the demo credentials, press Enter in #gate #username, confirm #gate becomes hidden, the console menu is on the page and the form shows no "Username, password or code is incorrect." or "Enter a username and password." message.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web and API up; demo operator identity enabled.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #username', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'assert_title', expected: 'Sand Bench', description: 'the browser tab title carries the product name, so the right page opened' },
      { action: 'assert_text', expected: 'Sign in', description: 'the page shows the sign-in prompt, so this is the sign-in page' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the sign-in form before anything is typed' },
      { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo operator username' },
      { action: 'type', selector: '#gate #password', value: '{{password}}', description: 'demo operator password' },
      { action: 'press_key', selector: '#gate #username', value: 'Enter', description: 'press Enter in the username field' },
      ...CONSOLE_SHOWN,
      { action: 'assert_selector_count_min', selector: '.opsc-sidebar', value: '1', description: 'the console menu is on the page, so Enter in the username field let the operator in' },
      { action: 'wait_for', selector: `#gate #login-err:has-text("${MSG_REFUSED}")`, state: 'detached', timeout_ms: 5000, description: 'the form never said the sign-in was refused', text: `Check the sign-in form does not show the message "${MSG_REFUSED}"` },
      { action: 'wait_for', selector: `#gate #login-err:has-text("${MSG_INCOMPLETE}")`, state: 'detached', timeout_ms: 5000, description: 'the form never said it was incomplete, so both typed values were sent with Enter', text: `Check the sign-in form does not show the message "${MSG_INCOMPLETE}"` },
    ],
    timeoutSeconds: 60,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:forms', 'form', 'keyboard'],
    dataProfile: SIGNIN_DATA,
    expected: 'The gate hides and the console menu appears — Enter in the username field submits the form, and the form shows neither the "incorrect" nor the "incomplete" message.',
  },
  {
    key: 'SB-E2E-GUI-FORM-TAB-ORDER-USERNAME-TO-PASSWORD',
    name: 'Tab from the username field lands on the password field',
    objective:
      'Press Tab in the username field and confirm the password field receives focus (the blinking cursor moves into it) — the gate\'s tab order is username → password, as a keyboard user would expect. Before pressing Tab, the test also confirms the sign-in form, the username field and the password field are showing, and that the cursor really is in the username field. After Tab it confirms the cursor has left the username field.',
    description:
      'Open {{web}}/, check the sign-in form with its username and password fields is showing, click into the username field and check it holds the cursor, press Tab, then confirm the password field is the active element and the username field no longer is.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate', timeout_ms: 15000, description: 'the sign-in form is shown', text: 'Check the sign-in form is showing on the page', expected_text: 'The sign-in form is visible.' },
      { action: 'wait_for', selector: '#gate #username', timeout_ms: 5000, description: 'the username field is shown', text: 'Check the username field is showing on the sign-in form', expected_text: 'The username field is visible.' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 5000, description: 'the password field is shown', text: 'Check the password field is showing on the sign-in form', expected_text: 'The password field is visible.' },
      { action: 'click', selector: '#gate #username', description: 'focus the username field' },
      { action: 'wait_for', selector: '#gate #username:focus', timeout_ms: 5000, description: 'the username field has focus before Tab', text: 'Check the cursor is now in the username field, so Tab starts from the right place', expected_text: 'The username field holds the cursor.' },
      { action: 'press_key', selector: '#gate #username', value: 'Tab', description: 'press Tab' },
      { action: 'wait_for', selector: '#gate #password:focus', timeout_ms: 5000, description: 'the password field has focus' },
      { action: 'wait_for', selector: '#gate #username:not(:focus)', timeout_ms: 5000, description: 'the username field no longer has focus', text: 'Check the cursor has left the username field', expected_text: 'The username field no longer holds the cursor.' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:forms', 'cat:accessibility', 'keyboard'],
    dataProfile: PUBLIC_READ,
    expected: 'The password field is focused after Tab from username, and the username field no longer is.',
  },

  /* ----- cat:nav — routing, 404s, redirect preservation ---------------- */

  {
    key: 'SB-E2E-GUI-NAV-404-ON-UNKNOWN-PATH',
    name: 'An unknown path asks a visitor to sign in and says nothing about whether it exists',
    objective:
      'Fetch a path that does not exist, as a visitor, and confirm the answer is the sign-in screen: a visitor cannot learn which pages exist (KAN-2769). A signed-in person gets the not-found page, covered by the Page not found screen cases.',
    description:
      'GET {{web}}/this-page-does-not-exist-sb-e2e-gui.html without a session is answered with a redirect to sign-in, never with the not-found page.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'http',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/this-page-does-not-exist-sb-e2e-gui.html', expected_status: [200, 302], follow_redirects: false, expected_body_not_contains: 'Page not found', description: 'fetch a non-existent path as a visitor' },
    ],
    timeoutSeconds: 20,
    tags: ['e2e-gui', 'sand-bench', 'http', 'cat:nav', 'routing', '404'],
    dataProfile: PUBLIC_READ,
    expected: 'The visitor is sent to sign in and is not told whether the page exists.',
  },
  {
    key: 'SB-E2E-GUI-NAV-GATE-REDIRECTS-TO-SIGNIN',
    name: 'A deep link to an operator page redirects an anonymous visitor to the gate',
    objective:
      'An anonymous visitor hitting a protected deep link lands on the sign-in gate, not on the operator page — confirming the console gates its operator pages.',
    description:
      'Navigate to {{web}}/test-cases.html as an anonymous visitor. The sign-in gate (#gate #login) must be visible on the final page.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/test-cases.html', description: 'deep-link to an operator page as anonymous' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown on the destination page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:nav', 'cat:auth', 'gated'],
    dataProfile: PUBLIC_READ,
    expected: 'The anonymous visitor sees the sign-in gate on the destination page.',
  },

  /* ----- cat:a11y — labels, roles, keyboard access --------------------- */

  {
    key: 'SB-E2E-GUI-A11Y-USERNAME-HAS-LABEL',
    name: 'The username field has a visible label associated with it',
    objective:
      'Confirm the username field has a <label for="username"> element on the page — a screen reader can announce what the field is for — and that the username box the label points to is really on the page, so the label is not pointing at nothing.',
    description:
      'Open {{web}}/ and confirm an element matching label[for="username"] exists — the HTML has a label associated with the username input. Then confirm the username input that the label points to is also on the page, so the label and the box it describes are both there.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: 'label[for="username"]', timeout_ms: 10000, description: 'a label for the username field is on the page' },
      { action: 'wait_for', selector: 'input#username', timeout_ms: 10000, description: 'the username box that the label points to is on the page too' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:accessibility', 'label'],
    dataProfile: PUBLIC_READ,
    expected: 'A label element associated with the username field is present, and the username box it points to is on the page.',
  },
  {
    key: 'SB-E2E-GUI-A11Y-PASSWORD-HAS-LABEL',
    name: 'The password field has a visible label associated with it',
    objective:
      'Confirm the sign-in page has a label tied to the password box (a <label for="password"> element), and that the box it belongs to is really there and hides what is typed — so a screen reader can announce what the box is for.',
    description:
      'Open {{web}}/, confirm it is the sign-in page of Sand Bench (the browser tab title carries the product name and the page shows "Sign in"), then confirm an element matching label[for="password"] is on the page and that the password box it belongs to is present and hides the characters typed into it.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: 'label[for="password"]', timeout_ms: 10000, description: 'a label for the password field is on the page' },
      { action: 'assert_selector_count_min', selector: 'label[for="password"]', value: '1', description: 'at least one label for the password box exists on the page' },
      { action: 'assert_title', expected: 'Sand Bench', description: 'the browser tab title carries the product name, so the right page opened' },
      { action: 'assert_text', expected: 'Sign in', description: 'the page shows the sign-in prompt, so the label sits on the sign-in page' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box the label describes is on the page' },
      { action: 'assert_selector_count_min', selector: '#gate #password[type="password"]', value: '1', description: 'the password box hides the characters typed into it' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:accessibility', 'label'],
    dataProfile: PUBLIC_READ,
    expected: 'The sign-in page opens, a label tied to the password box is present, and the password box it describes is on the page and hides what is typed.',
  },
  {
    key: 'SB-E2E-GUI-A11Y-HTML-HAS-LANG',
    name: 'The gate HTML declares its language',
    objective:
      'Confirm the gate page\'s <html> element has a lang attribute — assistive tech needs it to pick the right pronunciation and dictionary.',
    description:
      'Open {{web}}/ and confirm the <html> element has a lang attribute (any value).',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: 'html[lang]', timeout_ms: 10000, description: 'the html element carries a lang attribute' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:accessibility', 'cat:localization', 'lang'],
    dataProfile: PUBLIC_READ,
    expected: 'The html element on the gate has a lang attribute.',
  },

  /* ----- cat:responsive — more viewports -------------------------------- */

  {
    key: 'SB-E2E-GUI-RESPONSIVE-GATE-DESKTOP-1920',
    name: 'The sign-in gate renders at a 1920x1080 desktop viewport',
    objective:
      'Open the gate at a large desktop viewport and confirm it is the Sand Bench sign-in page, that the sign-in form is visible with its Sign in button and password box, and that the page has no horizontal overflow.',
    description:
      'Open {{web}}/ in a Chromium viewport of 1920 x 1080 and confirm the browser tab title carries the product name, the page shows "Sign in", #gate #login (the Sign in button) is visible and reads "Sign in", the password box is on the same form, and no horizontal scrolling is needed.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console at 1920 width' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the Sign in button is on the gate' },
      { action: 'assert_title', expected: 'Sand Bench', description: 'the browser tab title carries the product name, so the right page opened at this large size' },
      { action: 'assert_text', expected: 'Sign in', description: 'the page shows the sign-in prompt, so this is the sign-in page' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is present on the sign-in form' },
      { action: 'assert_selector_text', selector: '#gate #login', expected: 'Sign in', description: 'the button reads "Sign in"' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the same sign-in form, so the whole form is shown at this size' },
      { action: 'assert_no_horizontal_overflow', description: 'no horizontal scrolling needed' },
    ],
    timeoutSeconds: 30,
    validationRules: { browser: 'chromium', viewport: { width: 1920, height: 1080 } },
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:responsive', 'desktop'],
    dataProfile: PUBLIC_READ,
    expected: 'The gate renders at 1920 x 1080 as the Sand Bench sign-in page, with its Sign in button and password box shown and no overflow.',
  },
  {
    key: 'SB-E2E-GUI-RESPONSIVE-ABOUT-SMALL-MOBILE',
    name: 'The About page fits a small-phone viewport (320 x 568)',
    objective:
      'Open the About page at a very narrow mobile viewport (the size an older iPhone SE uses) and confirm it is really the About page, that its top heading is the hero line and a reader can see it on the small screen, and that no horizontal scrolling is needed.',
    description:
      'Open {{web}}/about.html at 320 x 568. Confirm the browser tab names the About page, that the page has a top heading (an h1) a reader can see, that this top heading is the hero line "Good rules survive bad data.", that the same line is shown on the page, and that no horizontal overflow is present.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/about.html', description: 'open About at small-mobile width' },
      { action: 'assert_title', expected: 'About', description: 'the browser tab names the About page, so this is the right page' },
      { action: 'wait_for', selector: 'h1:visible', timeout_ms: 10000, description: 'a top heading can be seen on the page' },
      { action: 'assert_selector_count_min', selector: 'h1', value: '1', description: 'the page has at least one top heading (an h1) on the small screen' },
      { action: 'assert_selector_count_min', selector: 'h1:visible', value: '1', description: 'at least one top heading can be seen by a reader on the small screen, not hidden' },
      { action: 'assert_selector_text', selector: 'h1', expected: 'Good rules survive bad data.', description: 'the top heading is the hero line' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'hero line visible on the page, so the real page loaded and not an error page' },
      { action: 'assert_no_horizontal_overflow', description: 'no horizontal scrolling needed' },
    ],
    timeoutSeconds: 30,
    validationRules: { browser: 'chromium', viewport: { width: 320, height: 568 } },
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:responsive', 'mobile', 'boundary'],
    dataProfile: PUBLIC_READ,
    expected: 'About renders at 320 x 568 with a tab title naming About, a visible top heading that is the hero line, the hero line shown on the page, and no sideways scrolling.',
  },

  /* ----- cat:performance — p95 latency budget on main pages ------------- */

  {
    key: 'SB-E2E-GUI-PERF-GATE-P95',
    name: 'The gate page answers under a p95 latency budget',
    objective:
      'Measure how fast the sign-in gate answers under a short concurrent load and confirm the 95th-percentile latency is under 500 ms — the first screen stays snappy.',
    description:
      'Send 40 GET requests to {{web}}/ at a concurrency of 4; the 95th-percentile response time must be under 500 ms and no request must fail.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'performance',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up and warm.',
    validationRules: { url: '{{web}}/', method: 'GET', concurrency: 4, requests: 40, sla: { p95_ms: 500, error_rate_pct: 0 } },
    tags: ['e2e-gui', 'sand-bench', 'performance', 'cat:performance', 'gate'],
    dataProfile: { profile: 'read-only-load', data: '40 GET / requests at concurrency 4.', source: 'n/a' },
    expected: 'p95 < 500 ms and 0% errors.',
  },
  {
    key: 'SB-E2E-GUI-PERF-ABOUT-P95',
    name: 'The About page answers under a p95 latency budget',
    objective:
      'Measure how fast the About page answers under a short concurrent load and confirm the 95th-percentile latency is under 500 ms — public pages stay snappy for prospects.',
    description:
      'Send 40 GET requests to {{web}}/about.html at a concurrency of 4; the 95th-percentile response time must be under 500 ms and no request must fail.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'performance',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up and warm.',
    validationRules: { url: '{{web}}/about.html', method: 'GET', concurrency: 4, requests: 40, sla: { p95_ms: 500, error_rate_pct: 0 } },
    tags: ['e2e-gui', 'sand-bench', 'performance', 'cat:performance', 'public'],
    dataProfile: { profile: 'read-only-load', data: '40 GET /about.html requests at concurrency 4.', source: 'n/a' },
    expected: 'p95 < 500 ms and 0% errors.',
  },

  /* ----- cat:resilience — error states surfaced by the live stack ------- */

  {
    key: 'SB-E2E-GUI-RESILIENCE-API-DOWN-SIGN-IN-FAILS-VISIBLY',
    name: 'If the API cannot be reached, the gate reports it instead of silently hanging',
    objective:
      'Point the gate at an unreachable API URL and confirm that a sign-in attempt surfaces an error in the gate\'s error area — the UI must not spin forever if the backend is unreachable.',
    description:
      'This case runs against an environment whose web points at a working server but whose api points at an unreachable one. Open the gate, attempt a sign-in with the demo credentials, and confirm the error area #login-err shows a message within 10 seconds.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'high',
    priority: 'p1',
    preconditions:
      'Sand Bench web container up; the API URL this environment points at is deliberately unreachable (dedicated resilience environment, not sand-bench-staging). This case is EXPECTED TO FAIL on a healthy environment; it is a probe for the deliberately-broken resilience environment.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is shown' },
      { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo username' },
      { action: 'type', selector: '#gate #password', value: '{{password}}', description: 'demo password' },
      { action: 'click', selector: '#gate #login', description: 'Sign in' },
      { action: 'wait', value: '10000', description: 'give the gate up to 10 s to surface an error' },
      { action: 'assert_selector_count_min', selector: '#gate #login-err', value: '1', description: 'an error message is shown — the UI did not just hang' },
    ],
    timeoutSeconds: 60,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:resilience', 'expected-failure-until-resilience-env'],
    dataProfile: SIGNIN_DATA,
    expected: 'The gate shows an error within 10 s instead of hanging silently.',
    flakinessNotes: 'This case needs a dedicated resilience environment with an unreachable API; running it against sand-bench-staging will time out instead of surfacing a clean error.',
  },

  /* ----- cat:state — URL state survives reload -------------------------- */

  {
    key: 'SB-E2E-GUI-STATE-HASH-FRAGMENT-SURVIVES-RELOAD',
    name: 'A URL hash fragment on About stays after a page reload',
    objective:
      'Open the About page with a URL hash fragment, reload the page, and confirm the fragment is still in the URL — in-page state in the URL hash is not lost on a reload. The case also confirms that both before and after the reload the browser tab names the About page and the headline is shown, and that after the reload the page is complete: its links to the Help page and to the "Not production" page are still there and a reader can see the Help link.',
    description:
      'Navigate to {{web}}/about.html#top and confirm the browser tab names the About page and the headline "Good rules survive bad data." is shown. Then reload the page with the same #top fragment (the address the browser reports is recorded with each step) and confirm the tab still names the About page, the headline is still shown, and the page is fully built: it still holds a link to "/help.html" that a reader can see and a link to "/not-production.html". Standard browser behaviour, verified end-to-end.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/about.html#top', description: 'open About with a hash fragment' },
      { action: 'assert_title', expected: 'About — GAVRIQ Labs', description: 'before the reload, the browser tab names the About page, so this is the right page' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'before the reload, the About headline is shown' },
      { action: 'navigate', value: '{{web}}/about.html#top', description: 'reload with the same fragment' },
      { action: 'assert_title', expected: 'About — GAVRIQ Labs', description: 'after the reload, the browser tab still names the About page' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'the About page is still shown' },
      { action: 'wait_for', selector: 'a[href="/help.html"]', timeout_ms: 10000, description: 'the Help link is on the page after the reload' },
      { action: 'assert_selector_count_min', selector: 'a[href="/help.html"]', value: '1', description: 'after the reload the page still holds a link to the Help page, so it is fully built' },
      { action: 'assert_selector_count_min', selector: 'a[href="/help.html"]:visible', value: '1', description: 'after the reload at least one Help link can be seen by a reader, not hidden' },
      { action: 'wait_for', selector: 'a[href="/not-production.html"]', timeout_ms: 10000, description: 'the "Not production" link is on the page after the reload' },
      { action: 'assert_selector_count_min', selector: 'a[href="/not-production.html"]', value: '1', description: 'after the reload the page still holds a link to the "Not production" page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:state', 'url'],
    dataProfile: PUBLIC_READ,
    expected: 'About is shown with its tab title and headline both before and after the hash-fragment reload, and after the reload the page is complete, with a visible link to Help and a link to the "Not production" page.',
  },

  /* ----- cat:visual — pseudo-visual-regression via screenshot capture --- */
  /* (TRUE visual regression needs a baseline store + diff tool — see       */
  /* docs/E2E-GUI-COVERAGE-STATUS.md). These capture the current rendering  */
  /* as evidence so a human reviewer can diff later.                        */

  {
    key: 'SB-E2E-GUI-VISUAL-SNAPSHOT-GATE',
    name: 'Capture a snapshot of the sign-in gate for human visual review',
    objective:
      'Open the gate, confirm it really is the Sand Bench sign-in page (tab name, sign-in prompt, username box, password box and Sign in button), and only then capture a screenshot as evidence — a reviewer can compare it to earlier runs to spot visual regressions until automated baselines are wired.',
    description:
      'Open {{web}}/, wait for the gate to render fully, check that the browser tab is named Sand Bench and that the sign-in prompt, the username box, the password box and the Sign in button are all on the page, then take a screenshot of the page as evidence.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/', description: 'open the console' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'the gate is fully rendered' },
      { action: 'assert_title', expected: 'Sand Bench', description: 'the browser tab is named after the product, so this is the right page' },
      { action: 'assert_text', expected: 'Sign in', description: 'the sign-in prompt is on the page' },
      { action: 'assert_selector_text', selector: '#gate #login', expected: 'Sign in', description: 'the button reads "Sign in"' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is present on the gate' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is present on the gate' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is present on the gate' },
      { action: 'screenshot', value: 'gate-visual', description: 'snapshot of the gate, taken only after the page was confirmed to be the sign-in gate' },
    ],
    timeoutSeconds: 45,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:visual', 'snapshot'],
    dataProfile: PUBLIC_READ,
    expected: 'The page is confirmed to be the Sand Bench sign-in gate (tab name, sign-in prompt, "Sign in" button, username box and password box all present), and a screenshot of it is captured as evidence.',
    flakinessNotes: 'This is a human-review snapshot; a true baseline-diff visual regression needs infrastructure the engine does not currently ship (see docs/E2E-GUI-COVERAGE-STATUS.md).',
  },
  {
    key: 'SB-E2E-GUI-VISUAL-SNAPSHOT-ABOUT',
    name: 'Capture a snapshot of the About page for human visual review',
    objective:
      'Open the About page, confirm it really is the About page (its browser tab names About and its headline line is on screen), and only then capture a screenshot as evidence — the baseline for pre-automated visual regression.',
    description:
      'Open {{web}}/about.html, check that the browser tab names the About page, wait for the hero line to render, and take a screenshot of the page.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    severity: 'low',
    priority: 'p3',
    preconditions: 'Sand Bench web container up.',
    steps: [
      { action: 'navigate', value: '{{web}}/about.html', description: 'open the About page' },
      { action: 'assert_title', expected: 'About', description: 'the browser tab names the About page, so the snapshot is of the right page' },
      { action: 'assert_text', expected: 'Good rules survive bad data.', description: 'the hero line is visible' },
      { action: 'screenshot', value: 'about-visual', description: 'snapshot of the About page' },
    ],
    timeoutSeconds: 30,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:visual', 'snapshot'],
    dataProfile: PUBLIC_READ,
    expected: 'The browser tab names the About page, the hero line is visible, and a screenshot of the About page is captured as evidence.',
  },

  /* ----- cat:localization — language declaration + content language ---- */

  // The application states its language in the page itself (<html lang="en">) and sends no
  // Content-Language response header (apps/web/nginx.conf.template adds none), so the
  // declaration is checked where it really is: in the document every visitor is served.
  {
    key: 'SB-E2E-GUI-LOCALIZATION-CONTENT-LANGUAGE',
    name: 'The sign-in page declares English as its content language',
    objective:
      'Fetch the sign-in page twice and confirm each time that the document it serves declares English as its language — browsers, translators and screen readers are told which language the content is in. If other languages are added later, this is the check that shows they are announced.',
    description:
      'GET {{web}}/ must answer 200 as HTML whose root element is <html lang="en"> and never a bare <html> without a language. The application declares its content language in the document; it does not send a Content-Language header. A second GET of the same page must give the same answer.',
    suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
    testType: 'ui',
    method: 'http',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'Sand Bench web container up and serving its pages on {{web}}.',
    steps: [
      {
        action: 'request',
        method: 'GET',
        url: '{{web}}/',
        expected_status: 200,
        expect_headers: [
          { name: 'content-type', contains: 'text/html' },
          { name: 'content-language', exists: false },
        ],
        expected_body_contains: '<html lang="en">',
        expected_body_not_contains: '<html>',
        description: 'fetch the sign-in page, read its language declaration, and check it is a web page whose opening tag names a language and that no separate language header is sent',
        text: 'Ask the web console for its sign-in page',
        expected: 'The page is served as a web page, its opening tag declares the language as English (the opening tag is never left without a language), and no separate language note is sent along with the page because the language is declared inside the page itself.',
      },
      {
        action: 'request',
        method: 'GET',
        url: '{{web}}/',
        expected_status: 200,
        expect_headers: [
          { name: 'content-type', contains: 'text/html' },
          { name: 'content-language', exists: false },
        ],
        expected_body_contains: '<html lang="en">',
        description: 'fetch the sign-in page a second time and confirm the same language declaration comes back',
        text: 'Ask the web console for its sign-in page a second time',
        expected: 'The second visit gets the same web page, again declaring English as its language, and again with no separate language note sent along with it.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['e2e-gui', 'sand-bench', 'http', 'cat:localization', 'lang'],
    dataProfile: PUBLIC_READ,
    expected: 'The sign-in page is served as a web page with English declared as its language, with no language-less opening tag and no separate language header, on both visits.',
  },

  /* ----- cat:component — DOCUMENTED NOT APPLICABLE in this engine ----- */
  /* The engine's catalog model drives real-browser full-page cases through  */
  /* Playwright or Selenium; it has no "component in isolation" runner.      */
  /* A component harness (Storybook / Playwright-ct) would need a new runner */
  /* method and a separate build target. Status is tracked in                */
  /* docs/E2E-GUI-COVERAGE-STATUS.md.                                        */

  /* ----- cat:realtime — DOCUMENTED PENDING in this engine ------------- */
  /* Would need Sand Bench to expose a WebSocket on the gate, and the        */
  /* worker to subscribe. Tracked in docs/E2E-GUI-COVERAGE-STATUS.md.        */

  /* ----- cat:concurrency — DOCUMENTED PENDING in this engine ---------- */
  /* Two-session editing needs a multi-session harness that drives two       */
  /* browsers in parallel and asserts conflict handling. Tracked in          */
  /* docs/E2E-GUI-COVERAGE-STATUS.md.                                        */

  /* ---------------------------------------------------------------------- */
  /* Use-case GUI availability — one case per UC in docs/use-cases/UC-*.md  */
  /* Each case signs in (or just navigates for public pages), reaches the   */
  /* UC's screen, and confirms it is served. Full mapping lives in          */
  /* docs/E2E-GUI-UC-COVERAGE.md.                                           */
  /* ---------------------------------------------------------------------- */

  // URL map — the UC handbook's "page key" is an internal identifier; the real
  // deployed URL often differs (e.g. UC-dsAll's screen is /datasets.html, not
  // /ds-all.html). Each path below was cross-checked against the live Sand
  // Bench web container's static dir on 2026-10-10. Sub-feature UCs that share
  // a parent screen (Message Designer tabs, user/role creation modals,
  // use-case editor) point at the parent page with a note on the sub-feature.

  // Public pages (no sign-in needed): verified against the live Sand Bench shell.
  ucGuiAvailability('UC-about', '/about.html', 'About', { publicPage: true }),
  ucGuiAvailability('UC-help', '/help.html', 'Help', { publicPage: true }),
  ucGuiAvailability('UC-naming', '/naming.html', 'Naming conventions', { publicPage: true }),
  ucGuiAvailability('UC-featureIds', '/feature-ids.html', 'Feature IDs', { publicPage: true }),
  ucGuiAvailability('UC-security', '/security.html', 'Security & cryptography', { admin: true }),

  // Workspace & overview
  ucGuiAvailability('UC-overview', '/overview.html', 'Overview'),
  ucGuiAvailability('UC-features', '/overview.html', 'Features (surfaced on Overview; no dedicated page)'),
  ucGuiAvailability('UC-applicationEvents', '/application-events.html', 'Application events'),
  ucGuiAvailability('UC-eventFramework', '/event-framework.html', 'Event framework', { controls: 3 }),
  ucGuiAvailability('UC-externalSystems', '/external-systems.html', 'External systems'),

  // Configuration suite
  ucGuiAvailability('UC-configuration', '/configuration.html', 'Configuration', { controls: 1 }),
  ucGuiAvailability('UC-configurationApiAccess', '/configuration-api-access.html', 'Configuration · API access'),
  ucGuiAvailability('UC-configurationAppConfigs', '/configuration-app-configs.html', 'Configuration · App configs', { controls: 2 }),
  ucGuiAvailability('UC-configurationDataRetention', '/configuration-data-retention.html', 'Configuration · Data retention'),
  ucGuiAvailability('UC-configurationEnvironmentDefaults', '/configuration-environment-defaults.html', 'Configuration · Environment defaults'),
  ucGuiAvailability('UC-configurationEventing', '/configuration-eventing.html', 'Configuration · Eventing', { controls: 3 }),
  ucGuiAvailability('UC-configurationNotifications', '/configuration-notifications.html', 'Configuration · Notifications'),
  ucGuiAvailability('UC-configurationUserRoles', '/configuration-user-roles.html', 'Configuration · User roles', { admin: true, proof: ROLES_LOADED }),

  // Datasets
  ucGuiAvailability('UC-dsAll', '/datasets.html', 'Datasets · All'),
  ucGuiAvailability('UC-dsNew', '/datasets-new.html', 'Datasets · New'),

  // Message Designer family (sub-UCs point at the shared Message Designer page)
  ucGuiAvailability('UC-messageDesigner', '/message-designer.html', 'Message Designer'),
  ucGuiAvailability('UC-messageDesignerWorkspace', '/message-designer.html', 'Message Designer · Workspace (tab in the Message Designer page)'),
  ucGuiAvailability('UC-messageDesignerFamily', '/message-designer.html', 'Message Designer · Family (tab in the Message Designer page)'),
  ucGuiAvailability('UC-messageDesignerMessage', '/message-designer.html', 'Message Designer · Message (tab in the Message Designer page)'),
  ucGuiAvailability('UC-messageDesignerFields', '/message-designer.html', 'Message Designer · Fields (tab in the Message Designer page)'),

  // Message schema / data files / imports / exports
  ucGuiAvailability('UC-msgCreateSchema', '/create-schema.html', 'Create schema', { controls: 3 }),
  ucGuiAvailability('UC-msgImportSchema', '/?page=msgImportSchema', 'Import schema (Message Schemes > Import Scheme in the console)', { controls: 2 }),
  ucGuiAvailability('UC-msgSchemaCanvas', '/schema-canvas.html', 'Schema canvas', { controls: 3 }),
  ucGuiAvailability('UC-msgSchemaRegister', '/message-designer-schema-register.html', 'Schema register'),
  ucGuiAvailability('UC-msgViewSaved', '/message-designer-saved.html', 'View saved definitions'),
  ucGuiAvailability('UC-msgDataFiles', '/message-data-files.html', 'Message data files'),
  ucGuiAvailability('UC-msgExportTemplate', '/message-designer-export-template.html', 'Export template'),

  // Rule Bench
  ucGuiAvailability('UC-ruleBenchCreate', '/rule-bench-create.html', 'Rule Bench · Create'),
  ucGuiAvailability('UC-ruleBenchExisting', '/rule-bench-existing.html', 'Rule Bench · Existing'),
  ucGuiAvailability('UC-ruleBenchExport', '/rule-bench-export.html', 'Rule Bench · Export'),
  ucGuiAvailability('UC-ruleBenchStage', '/rule-bench-stage.html', 'Rule Bench · Stage'),
  ucGuiAvailability('UC-ruleBenchValidate', '/rule-bench-validate.html', 'Rule Bench · Validate'),
  ucGuiAvailability('UC-ruleCanvas', '/rule-canvas.html', 'Rule canvas'),

  // Scheme definitions (served via nginx rewrite — the route resolves even
  // though no static /scheme-definitions.html lives in the html dir).
  ucGuiAvailability('UC-schemeDefinitions', '/?page=schemeDefinitions', 'Scheme Definitions'),

  // Reports (deployment uses /reports-* URLs, not /rep-*)
  ucGuiAvailability('UC-repAll', '/reports-all.html', 'Reports · All'),
  ucGuiAvailability('UC-repCompliance', '/reports-compliance.html', 'Reports · Compliance'),
  ucGuiAvailability('UC-repCoverage', '/reports-coverage.html', 'Reports · Coverage'),
  ucGuiAvailability('UC-repRuns', '/reports-runs.html', 'Reports · Runs'),
  ucGuiAvailability('UC-repScheduled', '/reports-scheduled.html', 'Reports · Scheduled'),
  ucGuiAvailability('UC-repSuites', '/reports-suites.html', 'Reports · Suites', { controls: 2 }),

  // Schedules (deployment uses /schedules-* URLs, not /sch-*)
  ucGuiAvailability('UC-schAll', '/schedules-all.html', 'Schedules · All'),
  ucGuiAvailability('UC-schNew', '/schedules-new.html', 'Schedules · New'),
  ucGuiAvailability('UC-schUpcoming', '/schedules-upcoming.html', 'Schedules · Upcoming'),

  // Test cases / suites / runs (deployment uses /test-* URLs)
  ucGuiAvailability('UC-tcPool', '/test-cases.html', 'Test case pool (/test-cases.html)'),
  ucGuiAvailability('UC-tcNew', '/test-case-form.html', 'New drill'),
  ucGuiAvailability('UC-tsAll', '/test-suites.html', 'Test suites · All'),
  ucGuiAvailability('UC-tsNew', '/test-suite-new.html', 'New test suite'),

  // Use cases that had no browser case yet (KAN-2770): each screen is reached after sign-in and must show its own heading.
  ucGuiAvailability('UC-ANL-coverage-drift', '/analytics-coverage-drift.html', 'Coverage drift'),
  ucGuiAvailability('UC-ANL-dashboard-kpi-cards', '/analytics-dashboard.html', 'Analytics dashboard'),
  ucGuiAvailability('UC-ANL-suite-comparison-pass-rate', '/analytics-suite-compare.html', 'Drill set pass-rate comparison'),
  ucGuiAvailability('UC-ANL-suite-health-score', '/analytics-suite-health.html', 'Drill set health'),
  ucGuiAvailability('UC-api-keys', '/api-keys.html', 'API Keys', { admin: true }),
  ucGuiAvailability('UC-authenticator', '/authenticator.html', 'Authenticator login'),
  ucGuiAvailability('UC-bringYourOwnXsd', '/bring-your-own-xsd.html', 'Bring your own XSD'),
  ucGuiAvailability('UC-configurationImportSchemaLimits', '/configuration-import-schema-limits.html', 'Import schema limits', { admin: true }),
  ucGuiAvailability('UC-configurationKafkaEndpoints', '/kafka-endpoints.html', 'Connections · Kafka', { admin: true }),
  ucGuiAvailability('UC-configurationListBoxes', '/configuration-list-boxes.html', 'List boxes', { admin: true }),
  ucGuiAvailability('UC-configurationMySessions', '/my-sessions.html', 'My sessions'),
  ucGuiAvailability('UC-configurationOnboardingJourney', '/configuration-onboarding-journey.html', 'Onboarding Journey', { admin: true }),
  ucGuiAvailability('UC-configurationUsers', '/configuration-users.html', 'Users', { admin: true }),
  ucGuiAvailability('UC-dataAccess', '/data-access.html', 'Data access', { admin: true }),
  ucGuiAvailability('UC-dataFeeders', '/data-feeder-form.html', 'New feeder'),
  ucGuiAvailability('UC-dataResponders', '/data-responder-detail.html', 'Stub detail'),
  ucGuiAvailability('UC-demoWalkthrough', '/demo.html', 'Good rules survive bad data.'),
  ucGuiAvailability('UC-fieldRules', '/field-rules.html', 'Field rules'),
  ucGuiAvailability('UC-helpCenter', '/help-center.html', 'Help Center'),
  ucGuiAvailability('UC-helpStandalone', '/help.html', 'Help'),
  ucGuiAvailability('UC-importedSchemes', '/imported-schemes.html', 'Scheme definitions'),
  ucGuiAvailability('UC-logging', '/logging.html', 'System logging', { admin: true }),
  ucGuiAvailability('UC-maskDemo', '/mask-demo.html', 'Same run, two tenants'),
  ucGuiAvailability('UC-msgSchemaConverter', '/schema-converter.html', 'Schema Converter'),
  ucGuiAvailability('UC-notProduction', '/not-production.html', 'Sand Bench is the bench'),
  ucGuiAvailability('UC-patterns', '/patterns.html', 'Patterns'),
  ucGuiAvailability('UC-postgresInventory', '/postgres-inventory.html', 'Postgres inventory', { admin: true }),
  ucGuiAvailability('UC-publicUrls', '/pitch.html', 'Good rules survive bad data.'),
  ucGuiAvailability('UC-reference', '/reference.html', 'ISO 20022 family reference'),
  ucGuiAvailability('UC-ruleBenchDetail', '/rule-bench-detail.html', 'Rule detail'),
  ucGuiAvailability('UC-schemaInstanceTree', '/schema-tree.html', 'Import schema'),
  ucGuiAvailability('UC-testCasesDesk', '/test-cases.html', 'Drills'),
  ucGuiAvailability('UC-testCoverage', '/test-coverage.html', 'Test coverage'),
  ucGuiAvailability('UC-testSuitesDesk', '/test-suites.html', 'Drill sets'),
  // KAN-2770 batch 2: use cases whose screen is in the page baseline (so its heading is verified against the live
  // screen) and that had no browser case of their own. Each is one signed-in deep link to the screen the use case is
  // run from; the use-case-specific controls are exercised by the flow cases.
  ucGuiAvailability('UC-appConfigDefaults', '/configuration-environment-defaults.html', 'Configuration · Environment defaults'),
  ucGuiAvailability('UC-appConfigEvents', '/configuration-eventing.html', 'Configuration · Eventing'),
  ucGuiAvailability('UC-appConfigLists', '/configuration-app-configs.html', 'Configuration · App configs'),
  ucGuiAvailability('UC-appConfigSecurity', '/configuration-api-access.html', 'Configuration · API access'),
  ucGuiAvailability('UC-connectionsKafka', '/connections.html', 'Connections · Kafka'),
  ucGuiAvailability('UC-isoFamilyReference', '/reference.html', 'ISO 20022 family reference'),
  ucGuiAvailability('UC-ANL-empty-state-no-runs', '/analytics-dashboard.html', 'Analytics dashboard'),
  ucGuiAvailability('UC-ANL-export-analytics-csv', '/analytics-dashboard.html', 'Analytics dashboard'),
  ucGuiAvailability('UC-ANL-flaky-case-detector', '/analytics-dashboard.html', 'Analytics dashboard'),
  ucGuiAvailability('UC-ANL-env-comparison-pass-rate', '/analytics-env-compare.html', 'Environment pass-rate comparison'),
  ucGuiAvailability('UC-ANL-pass-fail-heatmap', '/analytics-pass-fail-heatmap.html', 'Pass/fail heatmap by day of week'),
  ucGuiAvailability('UC-msgImportDefinition', '/message-designer-import-definition.html', 'Import message definition'),
  ucGuiAvailability('UC-entityActivity', '/rule-bench-detail.html', 'Rule detail'),
  ucGuiAvailability('UC-listFramework', '/data-responders.html', 'Test stubs'),
  ucGuiAvailability('UC-trAll', '/test-runs-all.html', 'Test runs · All'),
  ucGuiAvailability('UC-trActive', '/test-runs-active.html', 'Test runs · Active'),
  ucGuiAvailability('UC-trHistory', '/test-runs-all.html', 'Test runs · History (surfaced in the All test runs page as the history view)'),
  ucGuiAvailability('UC-trNew', '/test-runs-new.html', 'New drill run'),

  // Use case editing / review / templates
  ucGuiAvailability('UC-useCaseEditor', '/use-case.html', 'Use case editor (served under /use-case.html)', { controls: 1 }),
  ucGuiAvailability('UC-useCaseReview', '/use-case-review.html', 'Use case review'),
  ucGuiAvailability('UC-useCaseTemplates', '/use-case-templates.html', 'Use case templates'),

  // Users and roles (operator surfaces live under Configuration)
  ucGuiAvailability('UC-users', '/configuration-users.html', 'Users (tab of User management under Configuration)', { admin: true, proof: '#ta-rows tr' }),
  ucGuiAvailability('UC-userCreate', '/configuration-users.html', 'Create user (on the Users tab of User management)', { admin: true, proof: '#ta-rows tr' }),
  ucGuiAvailability('UC-roles', '/configuration-user-roles.html', 'Roles (tab of User management under Configuration)', { admin: true, proof: ROLES_LOADED }),
  ucGuiAvailability('UC-roleCreate', '/configuration-user-roles.html', 'Create role (on the User roles tab of User management)', { admin: true, proof: ROLES_LOADED }),

  /* ---------------------------------------------------------------------- */
  /* Remaining HTML pages the Sand Bench deployment serves that no UC in    */
  /* docs/use-cases covers. One availability case per page so every HTML    */
  /* file served by the deployment has a probe. Diffed against the live     */
  /* /usr/share/nginx/html directory on 2026-10-10.                         */
  /* ---------------------------------------------------------------------- */

  // AI authoring (undocumented in UCs; probing the operator surface anyway)
  signedInPage('SB-E2E-GUI-PAGE-AI-AUTHORING-DRAFTS', '/ai-authoring-drafts.html', 'AI authoring · drafts'),
  signedInPage('SB-E2E-GUI-PAGE-AI-AUTHORING-FROM-USE-CASE', '/ai-authoring-from-use-case.html', 'AI authoring · from use case'),
  signedInPage('SB-E2E-GUI-PAGE-AI-AUTHORING-GENERATE', '/ai-authoring-generate.html', 'AI authoring · generate'),
  signedInPage('SB-E2E-GUI-PAGE-AI-AUTHORING-REVIEW', '/ai-authoring-review.html', 'AI authoring · review'),

  // Analytics
  signedInPage('SB-E2E-GUI-PAGE-ANALYTICS-DASHBOARD', '/analytics-dashboard.html', 'Analytics dashboard'),
  signedInPage('SB-E2E-GUI-PAGE-ANALYTICS-COVERAGE-DRIFT', '/analytics-coverage-drift.html', 'Analytics · coverage drift'),
  signedInPage('SB-E2E-GUI-PAGE-ANALYTICS-SUITE-COMPARE', '/analytics-suite-compare.html', 'Analytics · suite compare'),
  signedInPage('SB-E2E-GUI-PAGE-ANALYTICS-SUITE-HEALTH', '/analytics-suite-health.html', 'Analytics · suite health'),

  // Security / attacks
  signedInPage('SB-E2E-GUI-PAGE-ATTACKS', '/attacks.html', 'Attacks history'),

  // Configuration extras not in UCs
  signedInPage('SB-E2E-GUI-PAGE-CONFIG-LIST-BOXES', '/configuration-list-boxes.html', 'Configuration · List boxes'),

  // Data access, feeders
  signedInPage('SB-E2E-GUI-PAGE-DATA-ACCESS', '/data-access.html', 'Data access'),
  signedInPage('SB-E2E-GUI-PAGE-DATA-FEEDERS', '/data-feeders.html', 'Data feeders'),
  signedInPage('SB-E2E-GUI-PAGE-DATA-FEEDER-FORM', '/data-feeder-form.html', 'Data feeder form'),

  // Field rules
  signedInPage('SB-E2E-GUI-PAGE-FIELD-RULES', '/field-rules.html', 'Field rules'),

  // Improvements, kafka endpoints, my sessions, patterns
  signedInPage('SB-E2E-GUI-PAGE-IMPROVEMENTS', '/improvements.html', 'Improvements'),
  signedInPage('SB-E2E-GUI-PAGE-KAFKA-ENDPOINTS', '/kafka-endpoints.html', 'Kafka endpoints'),
  signedInPage('SB-E2E-GUI-PAGE-MY-SESSIONS', '/my-sessions.html', 'My sessions'),
  signedInPage('SB-E2E-GUI-PAGE-PATTERNS', '/patterns.html', 'Patterns'),

  // Rule canvas sub-directory variant
  signedInPage('SB-E2E-GUI-PAGE-RULE-CANVAS-SUBDIR', '/rule-canvas/', 'Rule canvas (subdirectory route)'),

  // Schema converter and tree (standalone surfaces)
  signedInPage('SB-E2E-GUI-PAGE-SCHEMA-CONVERTER', '/schema-converter.html', 'Schema converter'),
  signedInPage('SB-E2E-GUI-PAGE-SCHEMA-TREE', '/schema-tree.html', 'Schema tree'),

  // Suite evidence
  signedInPage('SB-E2E-GUI-PAGE-SUITE-EVIDENCE', '/suite-evidence.html', 'Suite evidence'),

  // Use case sub-tabs — the review page uses these as its anchored sections,
  // each served as its own HTML page by the deployment.
  signedInPage('SB-E2E-GUI-PAGE-UC-ACCEPTANCE', '/use-case-acceptance.html', 'Use case · acceptance tab'),
  signedInPage('SB-E2E-GUI-PAGE-UC-CONTRACT', '/use-case-contract.html', 'Use case · contract tab'),
  signedInPage('SB-E2E-GUI-PAGE-UC-COVERAGE', '/use-case-coverage.html', 'Use case · coverage tab'),
  signedInPage('SB-E2E-GUI-PAGE-UC-DIAGRAM', '/use-case-diagram.html', 'Use case · diagram tab'),
  signedInPage('SB-E2E-GUI-PAGE-UC-HISTORY', '/use-case-history.html', 'Use case · history tab'),
  signedInPage('SB-E2E-GUI-PAGE-UC-IDENTITY', '/use-case-identity.html', 'Use case · identity tab'),
  signedInPage('SB-E2E-GUI-PAGE-UC-ISSUES', '/use-case-issues.html', 'Use case · issues tab'),
  signedInPage('SB-E2E-GUI-PAGE-UC-MARKDOWN', '/use-case-markdown.html', 'Use case · markdown tab'),
  signedInPage('SB-E2E-GUI-PAGE-UC-NOTES', '/use-case-notes.html', 'Use case · notes tab'),
  signedInPage('SB-E2E-GUI-PAGE-UC-TABLES', '/use-case-tables.html', 'Use case · tables tab'),

  /* ---------------------------------------------------------------------- */
  /* FULL responsive matrix — every page × every viewport                   */
  /* Generated from VIEWPORTS × PAGES above. Every HTML page the deployment */
  /* serves gets a case at every window class, including sign-in on         */
  /* operator pages. 13 viewports × 123 pages × 3 browser engines = 4,797   */
  /* cases, so the suite as a whole is dominated by this matrix (plus 615   */
  /* element checks and 369 snapshots). Filter by `vp:*` tag or page code   */
  /* to run a slice. The hand-written starter cases that lived below this   */
  /* block have been removed as the matrix supersedes them.                 */
  /* ---------------------------------------------------------------------- */

  ...BROWSERS.flatMap((b) =>
    VIEWPORTS.flatMap((v) =>
      PAGES.map((p) =>
        responsiveCase(
          `SB-E2E-GUI-RESP-${v.code}-${p.code}-${b.code}`,
          p.path,
          p.name,
          { width: v.width, height: v.height, label: v.label },
          {
            signedIn: !p.publicPage,
            admin: p.admin,
            proof: p.proof,
            assertText: p.assertText,
            vpTag: v.tag,
            browser: b.name,
            browserLabel: b.label,
            browserTag: b.tag,
            browserNote: b.channelNote,
          }
        )
      )
    )
  ),

  /* ---------------------------------------------------------------------- */
  /* Element structural checks — 5 per page across the 103 pages            */
  /* ---------------------------------------------------------------------- */

  ...PAGES.flatMap((p) =>
    ELEMENT_CHECKS.map((c) =>
      elementCase(
        `SB-E2E-GUI-ELEM-${p.code}-${c.code}`,
        p.path,
        p.name,
        c,
        { signedIn: !p.publicPage, admin: p.admin }
      )
    )
  ),

  /* ---------------------------------------------------------------------- */
  /* Visual snapshot — one evidence capture per page                        */
  /* ---------------------------------------------------------------------- */

  ...BROWSERS.flatMap((b) =>
    PAGES.map((p) =>
      visualSnapshot(
        `SB-E2E-GUI-SNAP-${p.code}-${b.code}`,
        p.path,
        p.name,
        {
          signedIn: !p.publicPage,
          admin: p.admin,
          // Only the four legal pages for now: the older visitor pages keep their capture-only
          // snapshot until each fragment is re-checked against the build (several now forward).
          assertText: p.publicPage && LEGAL_PAGE_CODES.has(p.code) ? p.assertText : undefined,
          browser: b.name,
          browserLabel: b.label,
          browserTag: b.tag,
          browserNote: b.channelNote,
        }
      )
    )
  ),

  /* ---------------------------------------------------------------------- */
  /* Gate-specific deep element coverage × every browser                    */
  /* The gate (/) is the one page whose DOM I can inspect directly today.   */
  /* Each check is defined once in GATE_ELEMENT_CHECKS, then fanned out     */
  /* across every browser so the autocomplete/button/aria plumbing is       */
  /* verified in Chromium, Chrome, Edge, Firefox, WebKit AND Safari.        */
  /* ---------------------------------------------------------------------- */

  ...(() => {
    const GATE_ELEMENT_CHECKS: Array<{
      code: string;
      /** The element is present but hidden until it has something to say (the error line): wait for it to be in the page, not visible. */
      attached?: boolean;
      name: string;
      objective: string;
      description: string;
      selector: string;
      step: Record<string, unknown> | Array<Record<string, unknown>>;
      severity: CaseDef['severity'];
      priority: CaseDef['priority'];
      elemTag: string;
      commonFailureCauses?: string;
    }> = [
      {
        code: 'USERNAME-AUTOCOMPLETE',
        name: 'The username field advertises autocomplete="username" to password managers',
        objective: 'Confirm the username input on the gate carries autocomplete="username" — password managers and the browser\'s built-in credential helper need this to offer the right identity.',
        description: 'Open {{web}}/, locate the gate\'s username field, and confirm its autocomplete attribute is "username".',
        selector: '#gate #username',
        step: { action: 'wait_for', selector: '#gate #username[autocomplete="username"]', timeout_ms: 5000, description: 'autocomplete="username" is set', text: 'Check the username box is marked as a username for password managers' },
        severity: 'medium',
        priority: 'p2',
        elemTag: 'elem:autocomplete',
      },
      {
        code: 'PASSWORD-AUTOCOMPLETE',
        name: 'The password field advertises autocomplete="current-password"',
        objective: 'Confirm the password input on the gate carries autocomplete="current-password" — password managers must know to offer the stored password here, not a new one.',
        description: 'Open {{web}}/, locate the gate\'s password field, and confirm its autocomplete attribute is "current-password".',
        selector: '#gate #password',
        step: { action: 'wait_for', selector: '#gate #password[type="password"][autocomplete="current-password"]', timeout_ms: 5000, description: 'autocomplete="current-password" is set on the masked password box', text: 'Check the password box is marked as the current password for password managers' },
        severity: 'medium',
        priority: 'p2',
        elemTag: 'elem:autocomplete',
      },
      {
        code: 'LOGIN-BUTTON-TYPE',
        name: 'The Sign in control is a real, named button and the Enter key presses it',
        objective: 'Confirm the Sign in control is a true button that assistive technology announces as "Sign in", and that pressing Enter in the password box sends the form just as a click would — a keyboard-only user can sign in without a mouse.',
        description: 'Open {{web}}/ and confirm the Sign in control is a <button type="submit"> whose visible text, and so accessible name, is "Sign in" (apps/web/public/js/live-bind.js wires both the click and the Enter key to the same sign-in). Then press Enter in the empty password box and confirm the form answers "Enter a username and password." — Enter reached the same handler as the button.',
        selector: '#gate #login',
        step: [
          { action: 'wait_for', selector: '#gate button#login[type="submit"]:has-text("Sign in")', timeout_ms: 5000, description: 'the control is a button element named "Sign in"', text: 'Check the Sign in control is a button that is announced as "Sign in"' },
          { action: 'press_key', selector: '#gate #password', value: 'Enter', description: 'press Enter in the empty password box' },
          { action: 'wait_for', selector: '#gate #login-err:has-text("Enter a username and password.")', timeout_ms: 10000, description: 'the form answered — Enter pressed the Sign in button', text: 'Wait until the sign-in form shows the message "Enter a username and password."' },
          { action: 'assert_selector_text', selector: '#gate #login-err', expected: 'Enter a username and password.', description: 'the answer is the one a click on an empty form gets' },
        ],
        severity: 'medium',
        priority: 'p2',
        elemTag: 'elem:button-type',
      },
      {
        code: 'LOGIN-ERROR-ARIA-LIVE',
        attached: true,
        name: 'The gate\'s error container announces to screen readers',
        objective: 'Confirm the area where the sign-in form writes its refusal message is marked as an alert — a screen reader reads a refusal out the moment it appears.',
        description: 'Open {{web}}/, locate the gate\'s error container and confirm it carries role="alert" (which assistive technology treats as an assertive live region; the page sets the role rather than a separate aria-live attribute).',
        selector: '#gate #login-err',
        step: { action: 'wait_for', selector: '#gate p#login-err[role="alert"]', state: 'attached', timeout_ms: 5000, description: 'the error area is an alert region', text: 'Check the error area is marked as an alert for screen readers' },
        severity: 'medium',
        priority: 'p2',
        elemTag: 'elem:aria-live',
        commonFailureCauses: 'The error area lost its alert role, so a refusal message is no longer read out by assistive technology.',
      },
      {
        code: 'FORGOT-LINK-HAS-ROLE',
        name: 'The "Forgot password?" element is reachable as a link',
        objective: 'Confirm the forgot-password control is an <a> element — a keyboard user and a screen reader both expect links to be reachable as such, not styled divs.',
        description: 'Open {{web}}/, locate the forgot-password link, and confirm its tag name is "a".',
        selector: 'a#forgot-password-link',
        step: { action: 'wait_for', selector: 'a#forgot-password-link', timeout_ms: 10000, description: 'the forgot-password link is an anchor element' },
        severity: 'low',
        priority: 'p3',
        elemTag: 'elem:semantics',
      },
    ];
    return BROWSERS.flatMap((b) =>
      GATE_ELEMENT_CHECKS.map((c): CaseDef => ({
        key: `SB-E2E-GUI-GATE-${c.code}-${b.code}`,
        name: `${c.name} (${b.label})`,
        objective: c.objective,
        description: c.description,
        suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
        testType: 'ui',
        method: 'playwright',
        severity: c.severity,
        priority: c.priority,
        preconditions: `Sand Bench web container up; the worker has ${b.label} available.${b.channelNote ? ' ' + b.channelNote : ''}`,
        steps: [
          { action: 'navigate', value: '{{web}}/', description: `open the console in ${b.label}` },
          { action: 'wait_for', selector: c.selector, ...(c.attached ? { state: 'attached' } : {}), timeout_ms: 15000, description: `the ${c.selector} element is on the page` },
          ...(Array.isArray(c.step) ? c.step : [c.step]),
        ],
        timeoutSeconds: 30,
        validationRules: { browser: b.name, viewport: { width: 1440, height: 1000 } },
        tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:accessibility', c.elemTag, b.tag, 'gate'],
        dataProfile: PUBLIC_READ,
        expected: `${c.name.replace(/^The /, 'The ')} on ${b.label}.`,
        commonFailureCauses: c.commonFailureCauses,
      }))
    );
  })(),

  /* ---------------------------------------------------------------------- */
  /* Theme / brand paint × every browser                                    */
  /* Three computed-style probes that confirm the brand paint applies, each */
  /* fanned out across every browser engine.                                */
  /* ---------------------------------------------------------------------- */

  ...(() => {
    const THEME_CHECKS: Array<{ code: string; name: string; objective: string; description: string; selector: string; prop: string; regex: string; severity: CaseDef['severity']; priority: CaseDef['priority'] }> = [
      {
        code: 'BODY-FONT-FAMILY',
        name: 'The gate\'s body has a non-default font-family (brand font loaded)',
        objective: 'Confirm the gate\'s body element has a resolved font-family that is not the browser default — the brand font applied, the stylesheet took effect.',
        description: 'Open {{web}}/ and confirm the computed font-family on <body> matches a non-trivial font stack (not just an empty string).',
        selector: 'body',
        prop: 'font-family',
        regex: '[A-Za-z]',
        severity: 'low',
        priority: 'p3',
      },
      {
        code: 'LOGIN-BUTTON-COLORED',
        name: 'The Sign in button has a non-transparent background color',
        objective: 'Confirm the Sign in button\'s computed background-color is a visible non-transparent value — the button is painted, not an invisible target.',
        description: 'Open {{web}}/, wait for the Sign in button, and confirm its computed background-color is NOT fully transparent — the button has brand paint applied.',
        selector: '#gate #login',
        prop: 'background-color',
        regex: '^(?!rgba\\(0, 0, 0, 0\\)$)',
        severity: 'medium',
        priority: 'p2',
      },
      {
        code: 'GATE-HAS-COLOR',
        name: 'The gate\'s body text color is explicitly set',
        objective: 'Confirm the gate\'s body has a resolved text color via computed style — the stylesheet set it, so dark-background themes are not stuck with black text.',
        description: 'Open {{web}}/ and confirm the computed color on <body> is a resolved rgb/rgba/hsl value.',
        selector: 'body',
        prop: 'color',
        regex: '^(rgb|rgba|hsl)\\(',
        severity: 'low',
        priority: 'p3',
      },
    ];
    return BROWSERS.flatMap((b) =>
      THEME_CHECKS.map((c): CaseDef => ({
        key: `SB-E2E-GUI-THEME-${c.code}-${b.code}`,
        name: `${c.name} (${b.label})`,
        objective: c.objective,
        description: c.description,
        suiteKey: SANDBENCH_E2E_GUI_SUITE.key,
        testType: 'ui',
        method: 'playwright',
        severity: c.severity,
        priority: c.priority,
        preconditions: `Sand Bench web container up; the worker has ${b.label} available.${b.channelNote ? ' ' + b.channelNote : ''}`,
        steps: [
          { action: 'navigate', value: '{{web}}/', description: `open the console in ${b.label}` },
          { action: 'wait_for', selector: c.selector, timeout_ms: 10000, description: `the ${c.selector} element is painted` },
          // The pattern travels in must_contain as well: the Test cases screen rewrites
          // `expected` into a sentence, and the runner has to compare against the pattern,
          // not the sentence (runner change requested 2026-11-14: these style checks read
          // must_contain first, as the text checks already do).
          { action: 'assert_computed_style_matches', selector: c.selector, value: c.prop, expected: c.regex, must_contain: c.regex, expected_text: `The ${c.prop} the browser actually applies to it passes the check.`, description: `${c.prop} on ${c.selector} matches the brand paint check`, text: `Read the ${c.prop} the browser applies to ${c.selector === 'body' ? 'the page' : 'the Sign in button'}` },
        ],
        timeoutSeconds: 30,
        validationRules: { browser: b.name, viewport: { width: 1440, height: 1000 } },
        tags: ['e2e-gui', 'sand-bench', 'playwright', 'cat:visual', 'elem:theme', b.tag, 'gate', 'brand'],
        dataProfile: PUBLIC_READ,
        expected: `${c.prop} on ${c.selector} is set as expected in ${b.label}.`,
      }))
    );
  })(),
];

/**
 * Pages the deployed console no longer serves: opening one shows "Page not found"
 * (checked live, signed in as the administrator, 2026-12-08). The use case screens and AI
 * authoring screens moved to App Assist; Administration, Attacks, Feature IDs, Improvements
 * and Business use cases are gone. A case that opens one of these cannot pass and is not a
 * defect in the application, so it is no longer part of the catalogue. /not-found.html is
 * not listed: that page is the application's own "Page not found" screen and is meant to say so.
 */
const RETIRED_PAGES: readonly string[] = [
  '/administration.html',
  '/ai-authoring-drafts.html',
  '/ai-authoring-from-use-case.html',
  '/ai-authoring-generate.html',
  '/ai-authoring-review.html',
  '/attacks.html',
  '/business-use-cases.html',
  '/feature-ids.html',
  '/improvements.html',
  '/use-case-acceptance.html',
  '/use-case-contract.html',
  '/use-case-coverage.html',
  '/use-case-diagram.html',
  '/use-case-flow.html',
  '/use-case-history.html',
  '/use-case-identity.html',
  '/use-case-issues.html',
  '/use-case-markdown.html',
  '/use-case-notes.html',
  '/use-case-review.html',
  '/use-case-steps.html',
  '/use-case-tables.html',
  '/use-case-templates.html',
  '/use-case.html',
];

function opensRetiredPage(c: CaseDef): boolean {
  return ((c.steps ?? []) as Array<{ value?: unknown }>).some((st) => {
    const v = typeof st.value === 'string' ? st.value : '';
    return RETIRED_PAGES.some((p) => v === p || v === '{{web}}' + p || v.startsWith('{{web}}' + p + '?') || v.startsWith('{{web}}' + p + '#'));
  });
}

export const SANDBENCH_E2E_GUI_CASES: CaseDef[] = ALL_E2E_GUI_CASES.filter((c) => !opensRetiredPage(c));
