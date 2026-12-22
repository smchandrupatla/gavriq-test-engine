# E2E GUI tests — coverage status per category

Honest snapshot of how far the "every category" spec in `apps/api/src/catalog/sandbench-e2e-gui-cases.ts` is actually implemented against the engine's current model.

The engine runs catalog cases through four runner methods: `http`, `playwright`, `selenium`, `performance`, plus `e2e` (tester-army/e2e, agent-driven). The runner methods are code in `apps/worker/src/runners/`; adding a method is a non-trivial change (new runner, new worker capability, new catalog step vocabulary).

## Standing rule set 2026-10-10

**Every new GUI test case must fan out across all screen sizes AND all browsers.** The matrix flatMaps in `sandbench-e2e-gui-cases.ts` handle this automatically: appending a page to `PAGES`, a viewport to `VIEWPORTS`, or a browser to `BROWSERS` regenerates the full cartesian product. New hand-written GUI cases that don't fit a flatMap must still be explicitly spread across the six browsers (chromium, chrome, edge, firefox, webkit, safari) and, where behaviour is viewport-sensitive, across the thirteen viewports.

The worker image installs five browser channels: Playwright's bundled Chromium / Firefox / WebKit, plus Google Chrome stable and Microsoft Edge stable via `playwright install chrome msedge`. On Linux workers "Safari" uses the same Playwright WebKit engine; on a macOS worker it drives real Safari.

## Generated page matrix (checked 2026-12-23 against Sand Bench main at 6427323c)

The `PAGES` table in `sandbench-e2e-gui-cases.ts` has 136 rows. 24 of them point at screens this build no longer serves (the use case and AI authoring screens that moved to App Assist, and Administration, Attacks, Feature IDs, Improvements, Business use cases); every case that opens one of those addresses is dropped by `RETIRED_PAGES` before the catalogue is built. The other 112 pages each generate:

| Family | Key pattern | Per page | Cases |
|---|---|---|---|
| Responsive | `SB-E2E-GUI-RESP-<viewport>-<page>-<browser>` | 13 window sizes x 3 browser engines = 39 | 4,368 |
| Element checks | `SB-E2E-GUI-ELEM-<page>-<check>` | 5 | 560 |
| Snapshot evidence | `SB-E2E-GUI-SNAP-<page>-<browser>` | 3 | 336 |
| **Generated total** | | 47 | **5,264** |

The file holds 5,539 cases in all once the hand-written ones are counted (`SB-E2E-GUI-UC-*` 107, `-GATE-*` 30, `-PAGE-*` 16, `-SIGNED-*` 14, the two `-VISUAL-*` snapshots and the smaller families). Every key is unique.

Pages in the matrix (page codes): public — GATE, INDEX, ABOUT, HELP, PITCH, DEMO, NOT-PROD, SECURITY, NAMING, REFERENCE, AUTHENTICATOR, LOGGING, PG-INV, BYO-XSD, MASK-DEMO, HELP-CENTER, NOT-FOUND, LEGAL, PRIVACY, COOKIES, TERMS; signed in — ADMIN, AN-COV-DRIFT, AN-DASH, AN-SUITE-CMP, AN-SUITE-HEALTH, AN-ENV-CMP, AN-HEATMAP, API-KEYS, APP-EVENTS, CFG-API, CFG-APPS, CFG-RETENTION, CFG-ENV, CFG-EVENTING, CFG-LIST, CFG-IMPORT-LIMITS, CFG-ONBOARDING, CFG-NOTIFY, CFG-ROLES, CFG-USERS, CFG, CONNECTIONS, CREATE-SCHEMA, DATA-ACCESS, DATA-FEEDER-FORM, DATA-FEEDERS, DF-CURRENT-RUNS, DF-PAST-RUNS, DR-ALL, DR-AUDIT, DR-DETAIL, DR-FORM, DS-NEW, DS, EVENT-FW, EXT-SYS, FIELD-RULES, IMP-SCHEMES, IMPORT-SCHEME, KAFKA-EP, MSG-FILES, MSG-EXPORT, MSG-IMPORT, MSG-SAVED, MSG-REGISTER, MSG, MY-SESS, OVERVIEW, PATTERNS, REP-ALL, REP-COMPLIANCE, REP-COVERAGE, REP-RUNS, REP-SCHEDULED, REP-SUITES, RB-CREATE, RB-DETAIL, RB-EXISTING, RB-EXPORT, RB-STAGE, RB-VALIDATE, RC, RC-DIR, SCH-ALL, SCH-NEW, SCH-UPCOMING, SCHEMA-CANVAS, SCHEMA-CONVERTER, SCHEMA-TREE, SCHEME-DEFS, SHELL-DEMO, SUITE-EVIDENCE, TC-FORM, TC, TEST-COVERAGE, TR-ACTIVE, TR-ALL, TR-NEW, TS-FORM, TS-NEW, TS, USER-MGMT, MY-PROFILE, TR-HISTORY; administrator only — USER-CONFIG, USER-ROLES, ACTIVE-CONN, APP-CFG-DEFAULTS, APP-CFG-LISTS, APP-CFG-EVENTS, APP-CFG-SECURITY (ADMIN, CFG-ROLES, CFG-USERS, TEST-COVERAGE and USER-MGMT are opened as the administrator too).

Every document in `apps/web/public` of this build has a row except one:

- **`/ai-assistance.html` (AI assistance, administrator only) has no row.** Opened at its own address it forwards at once to the AI assistance tab of Security & access (`/app-config-security.html#ai-assistance`, `js/app-config-tabs.js`), so the tab title and the visible heading a person sees are "Security & access". A row must be named with the words the page shows (the page is not in `sandbench-page-baseline.ts`), and that name is already taken by the APP-CFG-SECURITY row, so every generated case would repeat an existing case's title. It needs an entry in the page baseline (title and heading "Security & access", with a check that the AI assistance tab is the one selected) before it can join the matrix.

Known stale identities (rows unchanged, recorded here so a failure is not mistaken for a product defect): the old addresses that now forward into an Application Configuration tab — CFG-ENV, CFG-RETENTION, CFG-IMPORT-LIMITS, CFG, CFG-APPS, CFG-LIST, NAMING, CFG-EVENTING, EVENT-FW, CFG-API, SECURITY and AUTHENTICATOR — still carry the old screen's own title in the page baseline (for example "API access"), while this build shows the host screen's title and heading (for example "Security & access") once the forward has happened. (APP-EVENTS is not affected: its baseline title "Events" is also the title of the Events screen it forwards to.)

Snapshots of the four legal pages (LEGAL, PRIVACY, COOKIES, TERMS) check the page's own words before the picture is taken, using the same words their responsive cases check, so a "not found" page or the sign-in page is never kept as evidence. The other snapshots of pages open to visitors still only take the picture. GATE and INDEX are still marked "no checkpoint" by the case validator, and several of those pages now forward elsewhere, so the words each one checks must be confirmed against the build before they get the same check.

## Covered end to end

Every category below has real, executable cases attached to the `sb-e2e-gui` suite under Quality assurance → E2E GUI tests. Filter the suite by the `cat:*` tag listed next to each name.

| Category | Tag | Status |
|---|---|---|
| Smoke | `cat:smoke` | ✅ HTTP-sweep over every public page |
| End-to-end flows | (no tag; the whole suite) | ✅ Sign-in, forgot-password, deep links, journey chains |
| Forms and validation | `cat:forms` | ✅ Required fields, invalid input, Enter/Tab, button state, error visibility |
| Navigation and routing | `cat:nav` | ✅ 404, deep links, redirect to gate, back/forward |
| Auth and permissions | `cat:auth` | ✅ 12 signed-in deep links, 8 anonymous-blocked checks |
| Visual (snapshot evidence) | `cat:visual` | ⚠ Partial — screenshots captured as human-review evidence; see "pending" below for true baseline-diff |
| Responsive layout | `cat:responsive` | ✅ 320 / 375 / 820 / 1440 / 1920 widths on gate + About |
| Cross-browser | (`firefox`, `webkit` tags) | ✅ Gate + About + Help + Disclosure + Demo in Firefox + WebKit; full sign-in in both |
| Accessibility (structural) | `cat:accessibility` | ⚠ Partial — label-for, html lang, tab order, keyboard submit; see "pending" for full axe scan |
| Performance | `cat:performance` | ✅ p95 latency bench on gate + About via `method: 'performance'` |
| Error and resilience | `cat:resilience` | ⚠ Partial — "API-down surfaces error" probe added as expected-failure-until-resilience-env; needs dedicated environment |
| Localization | `cat:localization` | ⚠ Partial — html lang + Content-Language header; see "pending" for RTL and translation surfaces |
| State persistence | `cat:state` | ✅ Session survives reload, hash fragment survives, deep-link while signed-in |

## Pending — needs infrastructure the engine does not currently ship

The spec items below are genuinely useful but the engine does not have the runner or workflow needed to execute them today. Each one is documented here instead of being faked as a passing case.

### Component tests (`cat:component`) — needs a component harness

The engine runs full-page browser cases only. "Mount a component in isolation and exercise its states, props, and events" needs a different build target (Storybook / Playwright Component Testing) that:
- builds the Sand Bench Web component bundle in isolation,
- exposes a test-only HTML harness per component,
- lets the catalog step reference a component by name instead of a page URL.

**What to add when this lands:** a `component` runner method, a `mount` step that takes a component name + props, and a per-component CaseDef for every shared component the Sand Bench repo exports.

### True visual regression (`cat:visual` baseline-diff)

The engine already captures screenshots as evidence (the two `SB-E2E-GUI-VISUAL-SNAPSHOT-*` cases do this). Converting that to baseline-diff visual regression needs:
- a baseline store (S3 bucket or git-LFS tracked folder) keyed by `<case-key, viewport, browser>`,
- a diff tool (odiff / pixelmatch) that fails when the diff ratio crosses a threshold,
- a baseline-update workflow (approve new baseline on purpose, not by accident).

**What to add when this lands:** a `visual_diff` step action in the Playwright runner that compares the current screenshot to the stored baseline and emits a diff image as evidence.

### Full accessibility scan (`cat:accessibility` with axe-core)

The structural a11y cases (labels, html lang, tab order) catch concrete regressions, but they don't substitute for an axe-core scan. Needs:
- `axe-core` loaded into the page via Playwright (`page.addScriptTag`),
- an `axe_scan` step action that runs `axe.run()` and fails on violations above a configured severity,
- a severity policy per page.

**What to add when this lands:** an `axe_scan` step action and a `maxViolations: {critical: 0, serious: 0, moderate: n}` field on CaseDef.

### Error / resilience with network mocks (`cat:resilience`)

The live-API-down case is in but needs a dedicated resilience environment. The richer vision — "slow responses, timeouts, offline, degraded JSON" — needs Playwright network interception (`page.route(...)`) wired into the runner:
- a `mock_route` step: pattern → fulfilled response (status, body, delay),
- a `go_offline` step,
- a per-case mock catalogue.

**What to add when this lands:** `mock_route` + `go_offline` step actions in the Playwright runner, plus a `mocks` field on CaseDef.

### Localization — translated strings + RTL (`cat:localization`)

The content-language header case is in. The deeper spec items — "translated strings render correctly", "RTL layout flows the right way" — need:
- a translated build of Sand Bench (which the current pinned staging commit does not ship),
- a locale selector in the environment config, so the catalog can run the same case under `en`, `he`, `ar`.

**What to add when the Sand Bench side ships a translation surface:** a `locale` field on the environment, and language-specific assertion strings in the catalog.

### Real-time updates (`cat:realtime`)

Needs Sand Bench to expose a WebSocket or SSE endpoint that the catalog can subscribe to, plus a `wait_for_event` step action in the Playwright runner.

### Concurrency (`cat:concurrency`)

Needs a multi-session harness that drives two browsers in parallel from one case and asserts conflict handling. The current Playwright runner opens one browser per case.

**What to add when this lands:** a `peer_session` block in CaseDef that spawns a second browser and runs a sub-sequence, plus assertions on cross-session state.

## Rules this catalog follows

Taken from the spec in the issue and worth re-stating:

- **Selectors.** The gate's own IDs are used (`#gate #username`, `#login`, …) because that is the actual Sand Bench shell. Not XPath, not brittle CSS compounds.
- **No fixed sleeps where it can be helped.** All waits are either `wait_for` on a selector or `wait_for_hidden`; the few `wait value="X"` are intentional debounces, each annotated with why.
- **Independent setup.** Every case starts from a cold navigate; none depend on earlier cases.
- **Expected failures are kept.** When a case probes a defect we know about (`SB-E2E-GUI-RESILIENCE-API-DOWN-SIGN-IN-FAILS-VISIBLY`), the `preconditions` and `flakinessNotes` fields spell out the environment it needs and the behaviour it is actually probing. The case stays in the catalog; it is not deleted to make the run green.
- **Credentials.** `{{username}}`/`{{password}}` are substituted from the environment's `config.vars`; nothing real is checked in.

## Running by category

Each case carries a `cat:<category>` tag. The console filters on tags; the npm scripts added in `package.json` (`test:e2e-gui:smoke`, `test:e2e-gui:nav`, …) call `scripts/run-category.mjs` which queues a run of just the cases matching one tag.
