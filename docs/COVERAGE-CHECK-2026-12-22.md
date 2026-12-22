# Coverage check: the Drill catalogue against Sand Bench Enterprise (22 December 2026)

## Summary in five lines

1. The engine holds **6,269 Drills** in **33 Drill sets** for Sand Bench: 5,098 drive a browser with Playwright, 1,102 call the application directly, 45 apply load, 17 drive a browser with Selenium and 7 let an AI agent drive a browser. A separate copy of Sand Bench's own checks (the SIT mirror) holds 305 files with 1,698 checks.
2. Three quarters of the catalogue (4,653 Drills) is one generated family that opens each page at 13 window sizes in 3 browsers and confirms the title, the heading and the fit. It proves pages open. It does not prove they work.
3. **Biggest gap 1, the screens are opened but not used.** Only 64 of the 5,122 browser Drills click, type or upload anything. Of the 109 pages in the product, 4 are worked in a browser (sign-in, About, Help, Pitch), 45 are worked only through the API, 47 are only opened, and 13 have no Drill at all.
4. **Biggest gap 2, most of the API is only knocked on.** Of 776 API addresses, 155 are really used by a Drill. 404 have only the one-per-address probe and 217 have nothing. Data responders, Data feeders, Analytics, Test coverage and "my account" have no Drill that uses them for real.
5. **Biggest gap 3, integration and long runs are thin.** App Assist (28 pages), the Swagger portal and the agent monitor have no Drill. No Drill reads a message back from the MQ desk, downloads a delivered file from the FTP desk, or covers a desk being down and coming back. The longest soak lasts 60 seconds. Selenium covers two journeys only: signing in and uploading a scheme file.

## What this check is, and what it is not

This is a **static check made from source code on 22 December 2026**. Nothing was run. It shows which Drills exist and what they touch. **It does not show whether any Drill passes or fails**, and it says nothing about flaky Drills or the latest Drill runs.

- Drill catalogue read: `apps/api/src/catalog/` in the engine, branch `main`. The count comes from loading the registered list (`SANDBENCH_ALL_CASES`) and counting it.
- Product read: the Sand Bench build under test, at commit `6427323c` (the same commit the SIT mirror was copied from).
- Words used here: a **Drill** is a test case, a **Drill set** is a test suite, a **Drill run** is a test run. These are the names the Sand Bench screens use. The engine's own code still says test case, test suite and test run.
- "The sweep" means the Drill set *Sand Bench API surface coverage*: one small probe per API address, built from a stored address list. Most of its probes only confirm that a caller who is not signed in is refused.
- A "feature Drill" is any Drill outside the sweep.

## 1. How many Drills there are, by kind

### By kind of Drill

| Kind of Drill | Drills | Drill sets |
|---|---:|---|
| GUI | 5,100 | Operator journeys through the console (5,011); Console & static screens (27); Browser & viewport matrix (24); Selenium baseline (16); Upload XSD test case (11); Upload XSD test case (Selenium) (11) |
| End-to-end | 9 | Sand Bench end-to-end journey: scheme to desk (5); Sand Bench → portal round-trips (4) |
| Functional API | 947 | Sand Bench API surface coverage (548); Use-case contracts (296); Field fidelity units (16); Behavior contracts (15); DB-viewer data quality (15); Compliance evidence (15); Upgrade compatibility (14); Deployed-surface smoke (13); Smoke: services suspended on the free host (7); Identity & login (5); Generated-message storage and JSON Schemas (3) |
| Endurance and performance | 46 | Latency benchmarks (29); Bounded soak (17) |
| Integration | 81 | API portal integration (16); Channel round trips (15); Sand Bench event emission (15); Kafka portal integration (11); MQ portal integration (11); FTP portal integration (11); Portal integration resilience (2) |
| Security and resilience | 86 | Auth attack surface (28); Robustness & error handling (15); Exposure scanning (15); Graceful degradation (14); Durability & consistency (14) |
| **Total** | **6,269** | 33 Drill sets |

The four browser journeys that walk from page to page (pitch to About to Help to sign-in, wrong then right password, abandoned password reset, sign-in to Overview to Users) sit inside the GUI count. The End-to-end row counts the API journeys and round trips.

### By how the Drill runs

| How the Drill runs | Drills |
|---|---:|
| browser (Playwright) (`playwright`) | 5,098 |
| direct API call (`http`) | 1,102 |
| load (`performance`) | 45 |
| browser (Selenium) (`selenium`) | 17 |
| browser driven by an AI agent (`e2e`) | 7 |

### By Drill set

| Drill set | Kind | Drills | How they run |
|---|---|---:|---|
| Operator journeys through the console (`sb-e2e-gui`) | GUI | 5,011 | browser (Playwright) 4,993, direct API call 9, browser driven by an AI agent 7, load 2 |
| Sand Bench API surface coverage (`sb-api-coverage`) | Functional API | 548 | direct API call 548 |
| Use-case contracts (`sb-usecase`) | Functional API | 296 | direct API call 261, browser (Playwright) 35 |
| Latency benchmarks (`sb-performance`) | Endurance and performance | 29 | load 28, direct API call 1 |
| Auth attack surface (`sb-pen-auth`) | Security and resilience | 28 | direct API call 28 |
| Console & static screens (`sb-screen`) | GUI | 27 | browser (Playwright) 25, direct API call 2 |
| Browser & viewport matrix (`sb-compat-browsers`) | GUI | 24 | browser (Playwright) 22, browser (Selenium) 2 |
| Bounded soak (`sb-endurance`) | Endurance and performance | 17 | load 15, direct API call 2 |
| Field fidelity units (`sb-unit`) | Functional API | 16 | direct API call 16 |
| Selenium baseline (`sb-selenium-baseline`) | GUI | 16 | browser (Playwright) 9, browser (Selenium) 4, direct API call 3 |
| API portal integration (`sb-api-portal`) | Integration | 16 | direct API call 16 |
| Channel round trips (`sb-integration`) | Integration | 15 | direct API call 15 |
| Behavior contracts (`sb-regression`) | Functional API | 15 | direct API call 15 |
| DB-viewer data quality (`sb-data-quality`) | Functional API | 15 | direct API call 15 |
| Robustness & error handling (`sb-non-functional`) | Security and resilience | 15 | direct API call 15 |
| Exposure scanning (`sb-vuln-scan`) | Security and resilience | 15 | direct API call 15 |
| Compliance evidence (`sb-compliance`) | Functional API | 15 | direct API call 12, browser (Playwright) 3 |
| Sand Bench event emission (`sb-event-emission`) | Integration | 15 | direct API call 15 |
| Upgrade compatibility (`sb-rolling-upgrade`) | Functional API | 14 | direct API call 14 |
| Graceful degradation (`sb-chaos`) | Security and resilience | 14 | direct API call 14 |
| Durability & consistency (`sb-dr`) | Security and resilience | 14 | direct API call 14 |
| Deployed-surface smoke (`sb-smoke`) | Functional API | 13 | direct API call 13 |
| Upload XSD test case (`sb-upload-xsd`) | GUI | 11 | browser (Playwright) 11 |
| Upload XSD test case (Selenium) (`sb-upload-xsd-selenium`) | GUI | 11 | browser (Selenium) 11 |
| Kafka portal integration (`sb-kafka-portal`) | Integration | 11 | direct API call 11 |
| MQ portal integration (`sb-mq-portal`) | Integration | 11 | direct API call 11 |
| FTP portal integration (`sb-ftp-portal`) | Integration | 11 | direct API call 11 |
| Smoke: services suspended on the free host (`sb-smoke-suspended-services`) | Functional API | 7 | direct API call 7 |
| Identity & login (`sb-identity`) | Functional API | 5 | direct API call 5 |
| Sand Bench end-to-end journey: scheme to desk (`sb-e2e-journey`) | End-to-end | 5 | direct API call 5 |
| Sand Bench → portal round-trips (`sb-portal-roundtrip`) | End-to-end | 4 | direct API call 4 |
| Generated-message storage and JSON Schemas (`sb-pending-features`) | Functional API | 3 | direct API call 3 |
| Portal integration resilience (`sb-portal-resilience`) | Integration | 2 | direct API call 2 |

### By key family

| Key family | Drills | What they check |
|---|---:|---|
| SB-E2E-GUI-RESP | 3,861 | Generated: each page opened at 13 window sizes in 3 browsers; checks the title, the heading and that nothing spills off the side |
| SB-E2E-GUI-ELEM | 495 | Generated: 5 structure checks per page (page title, language, labels and similar) |
| SB-E2E-GUI-SNAP | 297 | Generated: one screenshot per page in each of 3 browsers, kept as evidence (not compared with a reference picture) |
| SB-E2E-GUI-VISUAL | 2 | Two hand-written screenshot captures |
| SB-E2E-GUI-UC and -PAGE | 123 | One "this screen opens for its user" check per use case or page |
| SB-SEC | 105 | A visitor who is not signed in is refused a screen or the database viewer |
| SB-E2E-GUI (all other hand-written) | 149 | Sign-in form behaviour, public page links, themes, browser journeys, AI-agent Drills |
| SB-UC | 297 | Use-case flows: main, alternate and exception paths (263 through the API, 34 open the page in a browser) |
| SB-API (sweep) | 548 | One probe per API address from the stored address list |
| SB-API-PORTAL | 16 | API desk checks |
| SB-FTP | 11 | FTP desk checks |
| SB-KAFKA | 11 | Kafka desk checks |
| SB-MQ | 11 | MQ desk checks |
| SB-INT | 16 | Messages in and out over the four channels |
| SBE-RT | 4 | Sand Bench to desk round trips, one per channel |
| SBE-EV | 16 | An action in Sand Bench produces the right event |
| SBE-RES, SBE-GEN, SBE-SCHEMA | 5 | Delivery retries, stored generated messages, JSON Schema upload |
| E2E-JOURNEY | 5 | Scheme upload to message to desk, through the API |
| SB-END | 17 | Bounded soak |
| SB-PERF | 29 | Response-time benchmarks |
| SB-PT and SB-VS | 36 | Attack attempts on sign-in and exposure scans |
| SB-UPLOAD | 22 | Upload a scheme file in a browser (11 Playwright, 11 Selenium) |
| TC-SB and SB-CB | 40 | Selenium baseline and browser/window-size checks |
| SB-SMOKE, SB-UNIT, SB-REG, SB-DQ, SB-NF, SB-RU, SB-CH, SB-CP, SB-DR, SB-SCR, SB-ID | 153 | Smoke, field checks, behaviour contracts, data quality, robustness, upgrade, degradation, compliance, durability, static screens, identity |

### By registered test type

| Registered test type | Drills |
|---|---:|
| ui | 5,064 |
| integration | 643 |
| acceptance | 313 |
| performance | 46 |
| resilience | 43 |
| security | 43 |
| selenium-baseline | 27 |
| smoke | 16 |
| unit | 16 |
| regression | 15 |
| database | 15 |
| deployment | 14 |
| other | 14 |

### The SIT mirror (counted separately)

The folder `sit/cases` holds 305 files with 1,698 checks, copied from Sand Bench at commit `6427323c`. Five of the files belong to the engine (`00-te-smoke-gates`, `50-te-audit-integrity`, `50-te-detection-rules`, `50-te-message-quality`, `86-te-pentest`). Fifty files are Selenium files (748 checks) and four are load or soak files. These are not Drills in the catalogue: they do not appear on the Drills screen with a plain-language objective and steps. Where the mirror touches something the catalogue misses, the tables below say so.

## 2. Web pages

The product has **109 pages** (`.html` files under `apps/web/public`). The generated page list in the catalogue has 99 active rows. They reach 95 of the 109 pages, plus two screens that live inside the console (Scheme definitions and Import scheme).

| What the catalogue does with the page | Pages |
|---|---:|
| Worked in a browser: a Drill clicks, types or uploads on it | 4 |
| Worked through the API only: use-case flow Drills exist, but no Drill uses the page itself | 45 |
| Opens-and-fits checks only: it loads, the title and heading are right, nothing spills off the side, a visitor is refused | 47 |
| No Drill at all | 13 |

**Pages with no Drill at all (13):** `active-connections.html`, `ai-assistance.html`, `app-config-defaults.html`, `app-config-events.html`, `app-config-lists.html`, `app-config-security.html`, `cookies.html`, `legal.html`, `my-profile.html`, `privacy.html`, `terms.html`, `test-runs-history.html`, `user-configuration.html`.

Eleven of these are mentioned in the SIT mirror only. `ai-assistance.html` and `test-runs-history.html` are mentioned nowhere, in neither the catalogue nor the mirror. One more page, `user-roles.html`, has a single Drill, which only confirms a visitor is refused.

**Pages with opens-and-fits checks only (47):** `analytics-coverage-drift.html`, `analytics-dashboard.html`, `analytics-env-compare.html`, `analytics-pass-fail-heatmap.html`, `analytics-suite-compare.html`, `analytics-suite-health.html`, `api-keys.html`, `authenticator.html`, `bring-your-own-xsd.html`, `configuration-data-retention.html`, `configuration-import-schema-limits.html`, `configuration-list-boxes.html`, `configuration-onboarding-journey.html`, `connections.html`, `data-access.html`, `data-feeder-current-runs.html`, `data-feeder-form.html`, `data-feeder-past-runs.html`, `data-feeders.html`, `data-responder-audit.html`, `data-responder-detail.html`, `data-responder-form.html`, `data-responders.html`, `demo.html`, `field-rules.html`, `help-center.html`, `imported-schemes.html`, `kafka-endpoints.html`, `logging.html`, `mask-demo.html`, `message-designer-import-definition.html`, `my-sessions.html`, `not-found.html`, `not-production.html`, `patterns.html`, `postgres-inventory.html`, `reference.html`, `rule-bench-detail.html`, `rule-canvas/index.html`, `schema-converter.html`, `schema-tree.html`, `shell-demo.html`, `suite-evidence.html`, `test-coverage.html`, `test-suite-form.html`, `user-management.html`, `user-roles.html`.

**Pages worked through the API only (45):** `application-events.html`, `configuration-api-access.html`, `configuration-app-configs.html`, `configuration-environment-defaults.html`, `configuration-eventing.html`, `configuration-notifications.html`, `configuration-user-roles.html`, `configuration-users.html`, `configuration.html`, `create-schema.html`, `datasets-new.html`, `datasets.html`, `event-framework.html`, `external-systems.html`, `message-data-files.html`, `message-designer-export-template.html`, `message-designer-saved.html`, `message-designer-schema-register.html`, `message-designer.html`, `naming.html`, `overview.html`, `reports-all.html`, `reports-compliance.html`, `reports-coverage.html`, `reports-runs.html`, `reports-scheduled.html`, `reports-suites.html`, `rule-bench-create.html`, `rule-bench-existing.html`, `rule-bench-export.html`, `rule-bench-stage.html`, `rule-bench-validate.html`, `rule-canvas.html`, `schedules-all.html`, `schedules-new.html`, `schedules-upcoming.html`, `schema-canvas.html`, `security.html`, `test-case-form.html`, `test-cases.html`, `test-runs-active.html`, `test-runs-all.html`, `test-runs-new.html`, `test-suite-new.html`, `test-suites.html`.

**Pages worked in a browser (4, with the number of Drills that click or type):** `about.html` (2), `help.html` (1), `index.html` (37), `pitch.html` (3). The 22 upload Drills (11 Playwright, 11 Selenium) also work in a browser: they sign in and upload a scheme file through the Import scheme screen inside the console.

What this means in practice: nobody in the catalogue fills in the Drill form, creates a Drill set, starts a Drill run, builds a dataset, writes a rule, sets a schedule, adds a user or creates an API key **in a browser**. Those actions are tested through the API, or not at all.

Twenty-four older addresses (use-case screens, AI authoring, Administration, Attacks, Business use cases, Feature IDs, Improvements) were removed from the catalogue because the console no longer serves them. They now live in App Assist, which has 28 pages and no Drill (see section 4).

### Every page

| Page | Coverage in one phrase | Generated layout, element and screenshot checks | Other "it opens" or "visitor is refused" checks | Drills that click, type or upload in a browser | Use-case flow Drills | Journey Drills | Selenium Drills | SIT mirror files that mention it |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| about.html | Worked in a browser | 48 | 21 | 2 | 1 | 0 | 0 | 2 |
| active-connections.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 4 |
| ai-assistance.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| analytics-coverage-drift.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 1 |
| analytics-dashboard.html | Opens-and-fits checks only | 47 | 6 | 0 | 0 | 0 | 0 | 1 |
| analytics-env-compare.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 0 |
| analytics-pass-fail-heatmap.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 0 |
| analytics-suite-compare.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 1 |
| analytics-suite-health.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 1 |
| api-keys.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 0 |
| app-config-defaults.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 2 |
| app-config-events.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 2 |
| app-config-lists.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 2 |
| app-config-security.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 2 |
| application-events.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 7 |
| authenticator.html | Opens-and-fits checks only | 47 | 4 | 0 | 0 | 0 | 0 | 2 |
| bring-your-own-xsd.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 2 |
| configuration-api-access.html | Worked through the API only | 47 | 3 | 0 | 4 | 0 | 0 | 2 |
| configuration-app-configs.html | Worked through the API only | 47 | 3 | 0 | 5 | 0 | 0 | 3 |
| configuration-data-retention.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 2 |
| configuration-environment-defaults.html | Worked through the API only | 47 | 3 | 0 | 5 | 0 | 0 | 2 |
| configuration-eventing.html | Worked through the API only | 47 | 3 | 0 | 5 | 0 | 0 | 2 |
| configuration-import-schema-limits.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 1 |
| configuration-list-boxes.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 3 |
| configuration-notifications.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 1 |
| configuration-onboarding-journey.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 1 |
| configuration-user-roles.html | Worked through the API only | 47 | 4 | 0 | 15 | 0 | 0 | 3 |
| configuration-users.html | Worked through the API only | 94 | 6 | 0 | 10 | 1 | 0 | 2 |
| configuration.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| connections.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 5 |
| cookies.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| create-schema.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 7 |
| data-access.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 1 |
| data-feeder-current-runs.html | Opens-and-fits checks only | 47 | 1 | 0 | 0 | 0 | 0 | 1 |
| data-feeder-form.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 12 |
| data-feeder-past-runs.html | Opens-and-fits checks only | 47 | 1 | 0 | 0 | 0 | 0 | 1 |
| data-feeders.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 4 |
| data-responder-audit.html | Opens-and-fits checks only | 47 | 1 | 0 | 0 | 0 | 0 | 2 |
| data-responder-detail.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 2 |
| data-responder-form.html | Opens-and-fits checks only | 47 | 1 | 0 | 0 | 0 | 0 | 1 |
| data-responders.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 3 |
| datasets-new.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 9 |
| datasets.html | Worked through the API only | 47 | 4 | 0 | 5 | 0 | 0 | 5 |
| demo.html | Opens-and-fits checks only | 47 | 12 | 0 | 0 | 0 | 0 | 3 |
| event-framework.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| external-systems.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| field-rules.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 1 |
| help-center.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 3 |
| help.html | Worked in a browser | 47 | 16 | 1 | 5 | 0 | 0 | 7 |
| imported-schemes.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 2 |
| index.html | Worked in a browser | 95 | 64 | 37 | 0 | 3 | 6 | 18 |
| kafka-endpoints.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 0 |
| legal.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| logging.html | Opens-and-fits checks only | 47 | 4 | 0 | 0 | 0 | 0 | 2 |
| mask-demo.html | Opens-and-fits checks only | 47 | 4 | 0 | 0 | 0 | 0 | 1 |
| message-data-files.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 1 |
| message-designer-export-template.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| message-designer-import-definition.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 0 |
| message-designer-saved.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| message-designer-schema-register.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| message-designer.html | Worked through the API only | 47 | 8 | 0 | 23 | 0 | 0 | 1 |
| my-profile.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| my-sessions.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 0 |
| naming.html | Worked through the API only | 47 | 5 | 0 | 5 | 0 | 0 | 4 |
| not-found.html | Opens-and-fits checks only | 47 | 1 | 0 | 0 | 0 | 0 | 1 |
| not-production.html | Opens-and-fits checks only | 47 | 11 | 0 | 0 | 0 | 0 | 3 |
| overview.html | Worked through the API only | 47 | 4 | 0 | 10 | 1 | 0 | 1 |
| patterns.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 2 |
| pitch.html | Worked in a browser | 47 | 6 | 3 | 0 | 1 | 0 | 2 |
| postgres-inventory.html | Opens-and-fits checks only | 47 | 5 | 0 | 0 | 0 | 0 | 1 |
| privacy.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| reference.html | Opens-and-fits checks only | 47 | 9 | 0 | 0 | 0 | 0 | 3 |
| reports-all.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| reports-compliance.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 1 |
| reports-coverage.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 1 |
| reports-runs.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 1 |
| reports-scheduled.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 1 |
| reports-suites.html | Worked through the API only | 47 | 2 | 0 | 1 | 0 | 0 | 1 |
| rule-bench-create.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 3 |
| rule-bench-detail.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 1 |
| rule-bench-existing.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 8 |
| rule-bench-export.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| rule-bench-stage.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| rule-bench-validate.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| rule-canvas.html | Worked through the API only | 47 | 2 | 0 | 1 | 0 | 0 | 6 |
| rule-canvas/index.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 1 |
| schedules-all.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 8 |
| schedules-new.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 11 |
| schedules-upcoming.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| schema-canvas.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| schema-converter.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 2 |
| schema-tree.html | Opens-and-fits checks only | 47 | 3 | 0 | 0 | 0 | 0 | 2 |
| security.html | Worked through the API only | 47 | 8 | 0 | 5 | 0 | 0 | 4 |
| shell-demo.html | Opens-and-fits checks only | 47 | 1 | 0 | 0 | 0 | 0 | 1 |
| suite-evidence.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 7 |
| terms.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| test-case-form.html | Worked through the API only | 47 | 3 | 0 | 5 | 0 | 0 | 3 |
| test-cases.html | Worked through the API only | 47 | 6 | 0 | 5 | 0 | 0 | 3 |
| test-coverage.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 3 |
| test-runs-active.html | Worked through the API only | 47 | 3 | 0 | 5 | 0 | 0 | 2 |
| test-runs-all.html | Worked through the API only | 47 | 5 | 0 | 10 | 0 | 0 | 3 |
| test-runs-history.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| test-runs-new.html | Worked through the API only | 47 | 3 | 0 | 5 | 0 | 0 | 8 |
| test-suite-form.html | Opens-and-fits checks only | 47 | 2 | 0 | 0 | 0 | 0 | 9 |
| test-suite-new.html | Worked through the API only | 47 | 2 | 0 | 5 | 0 | 0 | 2 |
| test-suites.html | Worked through the API only | 47 | 5 | 0 | 5 | 0 | 0 | 7 |
| user-configuration.html | No Drill | 0 | 0 | 0 | 0 | 0 | 0 | 6 |
| user-management.html | Opens-and-fits checks only | 47 | 1 | 0 | 0 | 0 | 0 | 7 |
| user-roles.html | Opens-and-fits checks only | 0 | 1 | 0 | 0 | 0 | 0 | 5 |

## 3. The API

The product source registers **776 API addresses** (a method plus a path). 575 are written out one by one. 201 are produced by shared code: version history, notes and attachments for 18 kinds of record, archive and bulk actions for 7 kinds, and pause, resume and cancel for runs and schedules.

| What the catalogue does with the address | Addresses | Share |
|---|---:|---:|
| Really used by a feature Drill, with both a success and a refusal | 102 | 13% |
| Really used, success only (no negative or permission Drill) | 49 | 6% |
| Really used, refusal only | 4 | under 1% |
| Only a refusal probe from the sweep (sign-in required, or an unknown record is refused) | 249 | 32% |
| Only a sign-of-life probe from the sweep (it answers) | 155 | 20% |
| No Drill at all | 217 | 28% |

So **155 addresses are really used** and **621 are not**.

**No Drill at all (217).** 180 of these are the shared version, notes and history addresses: nothing in the catalogue saves a version, compares two versions, restores one, or adds a note to a record. The others are: `GET /rules/canvas/blank`, `GET /rules/canvas/palette`, `POST /rules/canvas/compile`, `POST /rules/canvas/simulate`, `GET /catalog/schemas/guidance`, `GET /catalog/schemas/ncname`, `GET /catalog/schemas/iso`, `GET /catalog/schemas/workbench`, `GET /catalog/schemas/templates`, `GET /catalog/schemas/baselines`, `POST /catalog/schemas/baselines`, `GET /catalog/schemas/drafts/:id/use`, `POST /catalog/schemas/infer`, `POST /catalog/schemas/samples`, `GET /catalog/schemas/drafts/:id/pack`, `POST /catalog/schemas/drafts/:id/rules/:ruleId/delete`, `POST /rules/bulk/:action`, `POST /rules/:id/archive`, `POST /datasets/bulk/:action`, `POST /datasets/:id/archive`, `POST /test-cases/bulk/:action`, `POST /test-cases/:id/archive`, `POST /test-suites/bulk/:action`, `POST /test-suites/:id/archive`, `POST /data-files/bulk/:action`, `POST /data-files/:id/archive`, `DELETE /data-files/:id`, `POST /reports/bulk/:action`, `POST /reports/:id/archive`, `DELETE /reports/:id`, `POST /schedules/bulk/:action`, `POST /schedules/:id/archive`, `POST /schedules/:id/pause`, `POST /schedules/:id/resume`, `POST /runs/:id/pause`, `POST /runs/:id/resume`, `POST /runs/:id/cancel`.

The sweep is built from a stored list of 548 addresses, taken from an older build label (`sbe-wt-pageauth`). This build has 229 addresses that are not on that list, so the sweep cannot reach them. One address on the list, `GET /session/page`, is no longer in the build: the Drill `SB-API-GET-SESSION-PAGE` aims at something that has gone.

**Resources with no feature Drill (46 resources, 295 addresses):** data-responders (38), analytics (34), test-coverage (26), data-feeders (22), me (20), admin/branding (20), field-rules (16), ai-authoring (12), onboarding-journey (10), user-prefs (9), legal (8), business-domain (7), access (7), api-keys (6), drafts (5), admin/ai-assist (4), data-feeder-runs (4), platform (4), dashboard (4), auth (3), improvement-library (3), jobs (2), privacy (2), users (2), improvements (2), lake (2), admin/tenants/user-limit (2), admin/tenants/signup-settings (2), admin/tenants/sessions (2), openapi.json (1), typologies (1), dmn (1), validate (1), actions (1), attacks (1), catalog/trees (1), catalog/structure (1), data-profiles (1), deliveries (1), message-store (1), admin/tenants/ (1), admin/tenants/signup-invites (1), admin/tenants/permissions (1), tenant (1), use-cases.md (1), support-contact (1).

**Addresses with only a happy-path Drill (49):** `GET /health`, `GET /ready`, `GET /resilience`, `GET /capabilities`, `GET /session/security-question`, `GET /admin/functional-access-profiles`, `GET /admin/data-access-profiles`, `GET /families`, `GET /schemas`, `GET /rules`, `GET /rules/export`, `GET /settings/eventing`, `GET /inbound/events`, `GET /integration`, `GET /external-systems/public`, `GET /external-systems`, `GET /naming-conventions`, `GET /generated-messages`, `GET /settings/logging`, `GET /assurance/chain`, `GET /events/catalog`, `GET /events/framework`, `GET /events/headers`, `GET /features`, `GET /foundation/status`, `GET /foundation/patterns`, `GET /catalog/iso/families`, `GET /list-boxes`, `GET /features/pages`, `GET /catalog/schemas/drafts`, `GET /catalog/schemas/published`, `POST /catalog/schemas/validate`, `POST /catalog/schemas/drafts/:id/tests`, `POST /catalog/schemas/build`, `GET /catalog/schemas/drafts/:id/rules`, `GET /catalog/signatures`, `GET /naming`, `GET /definitions`, `GET /data-files`, `GET /test-cases`, `GET /use-cases`, `GET /settings/use-cases`, `GET /ux/first-run`, `GET /ux/clock`, `GET /ux/demo/n2`, `GET /channel-targets`, `GET /security/health`, `GET /security/status`, `GET /security/policies`.

**Addresses with only a refusal Drill (4):** `PUT /message-types/:code`, `PUT /settings/logging`, `PATCH /settings/feature-access`, `POST /devtools/reseed-demo-identities`.

### Every resource

The `session` row is large because almost every Drill signs in first. The `(health)` row is the two addresses `/health` and `/ready`.

| Resource (the address starts /api/v1/ then this) | Addresses | No Drill at all | Only a refusal probe from the sweep | Only a sign-of-life probe from the sweep | Really used, success only | Really used, refusal only | Really used, success and refusal | Feature Drills that call it |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| data-responders | 38 | 10 | 20 | 8 | 0 | 0 | 0 | 0 |
| analytics | 34 | 0 | 18 | 16 | 0 | 0 | 0 | 0 |
| rules | 30 | 16 | 6 | 0 | 2 | 0 | 6 | 29 |
| test-cases | 29 | 12 | 6 | 6 | 1 | 0 | 4 | 16 |
| datasets | 26 | 12 | 5 | 2 | 0 | 0 | 7 | 14 |
| definitions | 26 | 10 | 9 | 3 | 1 | 0 | 3 | 13 |
| test-coverage | 26 | 0 | 16 | 10 | 0 | 0 | 0 | 0 |
| catalog/schemas | 24 | 12 | 1 | 0 | 6 | 0 | 5 | 9 |
| external-systems | 24 | 10 | 2 | 5 | 2 | 0 | 5 | 22 |
| session | 23 | 0 | 13 | 4 | 1 | 0 | 5 | 409 |
| settings | 23 | 0 | 9 | 4 | 3 | 2 | 5 | 14 |
| test-suites | 23 | 12 | 2 | 3 | 0 | 0 | 6 | 15 |
| data-feeders | 22 | 10 | 7 | 5 | 0 | 0 | 0 | 0 |
| runs | 21 | 13 | 1 | 2 | 0 | 0 | 5 | 47 |
| admin/branding | 20 | 10 | 6 | 4 | 0 | 0 | 0 | 0 |
| me | 20 | 0 | 15 | 5 | 0 | 0 | 0 | 0 |
| schedules | 19 | 14 | 1 | 0 | 0 | 0 | 4 | 15 |
| message-types | 17 | 10 | 0 | 0 | 0 | 1 | 6 | 30 |
| catalog/iso | 16 | 0 | 4 | 5 | 1 | 0 | 6 | 18 |
| field-rules | 16 | 10 | 3 | 3 | 0 | 0 | 0 | 0 |
| reports | 16 | 13 | 2 | 0 | 0 | 0 | 1 | 25 |
| schemas | 16 | 10 | 2 | 0 | 1 | 0 | 3 | 5 |
| catalog/designer-types | 15 | 10 | 2 | 0 | 0 | 0 | 3 | 27 |
| list-boxes | 15 | 10 | 3 | 1 | 1 | 0 | 0 | 2 |
| naming | 14 | 10 | 2 | 0 | 1 | 0 | 1 | 5 |
| security | 14 | 0 | 6 | 1 | 3 | 0 | 4 | 13 |
| ai-authoring | 12 | 0 | 9 | 3 | 0 | 0 | 0 | 0 |
| onboarding-journey | 10 | 0 | 6 | 4 | 0 | 0 | 0 | 0 |
| admin/tenants/users | 9 | 0 | 4 | 2 | 0 | 0 | 3 | 14 |
| use-cases | 9 | 0 | 2 | 1 | 1 | 0 | 5 | 11 |
| user-prefs | 9 | 0 | 5 | 4 | 0 | 0 | 0 | 0 |
| events | 8 | 0 | 1 | 1 | 3 | 0 | 3 | 42 |
| legal | 8 | 0 | 4 | 4 | 0 | 0 | 0 | 0 |
| access | 7 | 0 | 4 | 3 | 0 | 0 | 0 | 0 |
| business-domain | 7 | 0 | 4 | 3 | 0 | 0 | 0 | 0 |
| catalog/signatures | 7 | 0 | 4 | 2 | 1 | 0 | 0 | 2 |
| api-keys | 6 | 0 | 4 | 2 | 0 | 0 | 0 | 0 |
| ux | 6 | 0 | 2 | 1 | 3 | 0 | 0 | 27 |
| admin/users | 5 | 0 | 2 | 0 | 0 | 0 | 3 | 14 |
| devtools | 5 | 0 | 3 | 1 | 0 | 1 | 0 | 1 |
| drafts | 5 | 0 | 3 | 2 | 0 | 0 | 0 | 0 |
| admin/ai-assist | 4 | 0 | 2 | 2 | 0 | 0 | 0 | 0 |
| admin/functional-access-profiles | 4 | 0 | 0 | 0 | 1 | 0 | 3 | 10 |
| admin/tenants/roles | 4 | 0 | 2 | 1 | 0 | 0 | 1 | 9 |
| assurance | 4 | 0 | 2 | 1 | 1 | 0 | 0 | 1 |
| dashboard | 4 | 0 | 1 | 3 | 0 | 0 | 0 | 0 |
| data-feeder-runs | 4 | 0 | 3 | 1 | 0 | 0 | 0 | 0 |
| data-files | 4 | 3 | 0 | 0 | 1 | 0 | 0 | 5 |
| foundation | 4 | 0 | 0 | 2 | 2 | 0 | 0 | 1 |
| platform | 4 | 0 | 3 | 1 | 0 | 0 | 0 | 0 |
| auth | 3 | 0 | 0 | 3 | 0 | 0 | 0 | 0 |
| features | 3 | 0 | 1 | 0 | 2 | 0 | 0 | 6 |
| improvement-library | 3 | 0 | 1 | 2 | 0 | 0 | 0 | 0 |
| (health) | 2 | 0 | 0 | 0 | 2 | 0 | 0 | 33 |
| admin/tenants/sessions | 2 | 0 | 1 | 1 | 0 | 0 | 0 | 0 |
| admin/tenants/signup-settings | 2 | 0 | 1 | 1 | 0 | 0 | 0 | 0 |
| admin/tenants/user-limit | 2 | 0 | 1 | 1 | 0 | 0 | 0 | 0 |
| console | 2 | 0 | 0 | 1 | 0 | 0 | 1 | 8 |
| families | 2 | 0 | 0 | 1 | 1 | 0 | 0 | 1 |
| generated-messages | 2 | 0 | 0 | 0 | 1 | 0 | 1 | 8 |
| improvements | 2 | 0 | 1 | 1 | 0 | 0 | 0 | 0 |
| inbound | 2 | 0 | 0 | 0 | 1 | 0 | 1 | 28 |
| jobs | 2 | 0 | 1 | 1 | 0 | 0 | 0 | 0 |
| lake | 2 | 0 | 0 | 2 | 0 | 0 | 0 | 0 |
| privacy | 2 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| users | 2 | 0 | 1 | 1 | 0 | 0 | 0 | 0 |
| actions | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| admin/data-access-profiles | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 3 |
| admin/tenants/ | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| admin/tenants/permissions | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| admin/tenants/signup-invites | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| attacks | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| audit | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 5 |
| capabilities | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 10 |
| catalog/structure | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| catalog/trees | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| channel-targets | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 7 |
| data-profiles | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| deliveries | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| dmn | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| integration | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 1 |
| message-store | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| naming-conventions | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 3 |
| openapi.json | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| resilience | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 5 |
| support-contact | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| templates | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 1 |
| tenant | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| typologies | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| use-cases.md | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| validate | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |

## 4. Integration systems

| System | Drills that touch it | What they cover | Obvious flows with no Drill |
|---|---:|---|---|
| FTP desk | 13 | Health and readiness, file list and name filter, activity log, record search, a path outside the folder is refused, a missing file gives a clean "not found", the landing page, one round trip and one journey where Sand Bench delivers a file and the desk holds it | Download the delivered file and compare it with what was sent (the only download Drill expects a refusal). A file dropped in the folder being picked up by a Data responder. FTP server down, then back. Wrong sign-in details. A large file. Two files with the same name. The desk's own screen in a browser. |
| Kafka desk | 13 | Health and readiness, default topic, header list, activity log, one send that comes back through the test hub, two sends recorded separately, an empty send handled, one round trip and one journey | Consume from a topic at the desk (`/app/receive` is never called). Replay, repeat-send, fixtures, payload check, schema, filters, the four exports: 20 of the desk's 29 addresses are untouched. Broker down, then back. Order and duplicates across many messages. The desk's own screen. |
| MQ desk | 12 | Health and readiness, queue manager reachable, activity log, a send is accepted, two sends recorded separately, an empty send refused with a clear message, one journey. One further round trip checks, on the Sand Bench side only, that the queue manager accepted the message. | Put a message on a queue and read the same message back (`/app/receive` is never called). Queue manager down, then back. A message that cannot be processed. A Data responder replying on a queue. The desk's own screen. |
| API desk | 20 | Health and readiness, header list, inbound messages recorded for five message types, export matches what arrived, one round trip, one journey, a delivery event, and a refused delivery recorded as failed | Sending from the desk into Sand Bench (`/app/send`). A malformed or oversized body. A slow destination and a time-out. Retry after the destination recovers. The desk's own screens (home, help, install). |
| Shared desk functions (all four desks) | 0, apart from the record search | The record search (`/app/ledger`) is used as proof in the Drills above | Pause, retry, duplicate, templates, held (poison) messages, CSV export, audit list, status chart, header check: 20 of the 21 shared addresses have no Drill. |
| Test hub | 17 | Health, sending a message into Sand Bench on each of the four channels, one read of the inbox, two load Drills on health | Stubs, systems list, runs, calls, pump, schema check, coverage, Drill sets (`/hub/send`, `/hub/stubs`, `/hub/systems`, `/hub/runs`, `/hub/calls`, `/hub/pump`, `/hub/schema/validate`, `/hub/coverage`). Its two pages. |
| Database viewer | 49 | Health, table list, reading rows, 15 data-quality Drills on stored records, refusal without credentials or with wrong ones, a write is refused, load Drills | Export, clear data (must be refused without permission), background jobs, the data model view, connection settings (`/api/export`, `/api/clear`, `/api/jobs`, `/api/model`, `/api/meta`, `/api/config`, `/api/apps`). Its two pages in a browser. |
| App Assist | 0 | Nothing | Everything: sign in and sign out, the overview, the use-case list and each use-case tab, AI authoring, the agent control desk, the Jira board. 28 pages. The SIT mirror has 12 files that mention it. |
| Swagger portal | 0 | Nothing | The portal opens, lists every API address, and a "try it" read call works. The SIT mirror has 2 files that mention it. |
| Agent monitor | 0 | Nothing | The page opens, the snapshot answers, live events arrive. Nothing in the SIT mirror either. |

Across the four desks there is no Drill for an error path on the destination side except one: a destination that refuses a delivery is recorded as failed (`SBE-RES-DISPATCH-FATAL-RETRIES-THEN-ROLLBACK`). There is no Drill where a desk, broker or server is unreachable and then returns.

## 5. End-to-end Selenium and endurance

### Selenium (17 Drills)

| Journey | Drills | What happens |
|---|---:|---|
| Sign-in page loads and carries the product name | 2 | Open the sign-in page, see the username, password and Sign in controls and the brand |
| Sign in and reach the console | 2 | Sign in as the demo operator, the console appears |
| Sign-in page at two window widths | 2 | The page renders at 1920 and at 768 wide |
| Upload a scheme file | 11 | Sign in, choose a file (10 payment scheme files and 1 Markdown file), check it, confirm the upload, see it stored after a reload, then remove it |

The Selenium baseline Drill set also holds 12 Drills that do not use Selenium (9 Playwright, 3 direct API). The SIT mirror holds 50 Selenium files with 748 checks, which are not Drills.

**Missing in Selenium:** every journey after sign-in except the upload. No Selenium Drill creates a Drill, builds a Drill set, starts a Drill run, reads a result, makes a dataset or a rule, sets a schedule, opens a report, adds a user, signs out or resets a password.

### End-to-end journeys (13 Drills)

- Four browser journeys, all around sign-in: pitch to About to Help to sign-in; a wrong password then the right one; open the reset form, leave it, sign in; sign in, open Overview, open Users without signing in again.
- Five API journeys: upload a scheme and remove it; upload a scheme, make a message from it and deliver it to the API desk, the Kafka desk, the MQ desk and the FTP desk.
- Four round trips: one per channel, from a Sand Bench run to the desk.

**Missing:** a journey that a person follows on screen from start to finish, for example create a Drill, put it in a Drill set, start a Drill run and read the result. Also a journey that ends with reading the delivered message back at the destination.

### Endurance (17 Drills) and performance (29 Drills)

| What is held under load | Drills | Longest |
|---|---:|---|
| One read-only API address (ready, capabilities, security health, event list, public connections, resilience) | 8 | 60 seconds with 8 callers at once |
| One web page fetched again and again (sign-in, About, Security) | 3 | 60 seconds with 2 callers at once |
| The database viewer and the test hub | 3 | 200 requests |
| 200 sign-in attempts with wrong details | 1 | 200 requests |
| Health checks after the soak | 2 | one pass |

The 29 performance Drills time one address each, almost always a read that needs no sign-in. The longest runs 30 seconds.

**Missing:**
- Any soak longer than one minute. Nothing runs for 15 minutes, an hour or overnight.
- Signed-in work under load: creating Drill runs, generating messages, saving records.
- Deliveries to the four desks sustained over time, with a count at the end that every message arrived once.
- Many people signed in at once (the SIT mirror has two 100-user files; the catalogue has none).
- A browser kept open and used for a long time.
- Growth checks: does the database or the disk fill up after thousands of runs.
- Recovery: does the application return to normal speed after a restart in the middle of a soak.

## 6. The 30 most valuable missing Drills, most valuable first

| # | What a person does | What should happen | Kind of Drill |
|---:|---|---|---|
| 1 | Signs in, fills in the Drill form (`test-case-form.html`), saves, then finds the Drill in the list (`test-cases.html`), opens it and deletes it | The Drill is saved with what was typed, appears in the list, and is gone after the delete | Browser end-to-end (Playwright and Selenium) |
| 2 | Starts a Drill run on `test-runs-new.html`, watches it on `test-runs-active.html`, then opens it in `test-runs-all.html` | The run moves from started to finished and shows a result for each Drill | Browser end-to-end (Playwright and Selenium) |
| 3 | Sends a file by FTP from a Drill run, then downloads that file from the FTP desk | The downloaded file is the same, byte for byte, as the one sent | Integration |
| 4 | Puts a message on an MQ queue from a Drill run, then reads it back at the MQ desk | The same message comes back once, with the same content and headers | Integration |
| 5 | Publishes 100 messages to a Kafka topic, then consumes them at the Kafka desk | All 100 arrive once, in the order sent | Integration |
| 6 | Opens each of the 14 pages that have no working Drill (the four `app-config` pages, `user-configuration`, `my-profile`, `active-connections`, `ai-assistance`, `test-runs-history`, `terms`, `privacy`, `cookies`, `legal`, `user-roles`) | Each page opens with its title and heading at every window size (one line per page in the generated list gives 47 Drills each) | GUI (generated) |
| 7 | Starts a Drill run while the FTP server, the queue manager or the Kafka broker is unreachable, then brings it back and runs again | The first run is shown as failed with a clear reason; the second succeeds; nothing is delivered twice | Integration, error and reconnect |
| 8 | Builds a Drill set from two Drills on `test-suite-new.html` and opens it from `test-suites.html` | The Drill set lists exactly those two Drills | Browser end-to-end |
| 9 | Creates a stub on `data-responder-form.html`, sends a matching message, opens `data-responder-audit.html` | The stub replies as configured and the audit screen shows the exchange (38 addresses, no feature Drill today) | Functional API and GUI |
| 10 | Creates a Data feeder on `data-feeder-form.html`, starts it, watches current runs, stops it, opens past runs | The feeder sends at the set rate, stops when told, and the run is listed with its count (26 addresses, no feature Drill today) | Functional API and GUI |
| 11 | As an ordinary operator, opens `user-management.html`, `api-keys.html` and `test-coverage.html` and tries to change something | The change is refused with a clear message and nothing is altered | GUI and API permission |
| 12 | As administrator, adds a user with a role; signs in as that user; then deactivates the user | The new user sees only what the role allows, and cannot sign in after deactivation | Browser end-to-end (Selenium) |
| 13 | Changes a Drill twice, compares the two versions, restores the first | The comparison shows the difference and the Drill returns to its first content (180 version, note and history addresses have no Drill) | Functional API and GUI |
| 14 | Pauses a running Drill run, resumes it, then cancels another | The status changes each time and a cancelled run delivers nothing further | Functional API |
| 15 | Creates a schedule on `schedules-new.html`, sees it in Upcoming, pauses it, resumes it | A paused schedule starts no Drill run; a resumed one starts on time | Functional API and GUI |
| 16 | Signs in to App Assist, opens the use-case list, opens one use case and each of its tabs | Every one of the 28 App Assist pages opens for a signed-in person and refuses a visitor | GUI |
| 17 | Creates an API key on `api-keys.html`, calls the API with it, revokes it, calls again | The first call works, the call after revoking is refused | Functional API and GUI |
| 18 | Changes their own password on `my-profile.html` and ends another session on `my-sessions.html` | The old password stops working and the ended session is signed out (20 "my account" addresses have no feature Drill) | GUI and functional API |
| 19 | Lets Drill runs deliver messages to all four desks steadily for one hour | No rise in errors, response times stay level, every message is on the desk's record once | Endurance |
| 20 | Fifty people signed in at once list Drills and start Drill runs | Response times stay within the limit and nobody sees another organisation's data | Performance |
| 21 | Keeps the console open for an hour, moving between ten screens | The person stays signed in and no screen comes up blank or slow | Browser endurance |
| 22 | Creates a rule on `rule-bench-create.html`, checks it against a sample, stages it, exports it | The rule fires on the sample, appears as staged and the export contains it | Browser end-to-end |
| 23 | Completes a known set of Drill runs, then opens the analytics dashboard, heat map and Drill set health | The numbers on screen match the runs just made (34 addresses have a probe only) | Functional API and GUI |
| 24 | Loads a coverage report and opens `test-coverage.html` | The figures and the gaps list match the report (26 addresses have a probe only) | Functional API and GUI |
| 25 | Builds a schema from a sample message, saves a draft, publishes it, generates a message from it | The published schema produces a valid message (`schema-converter.html` and `schema-tree.html` are only opened today) | Functional API and GUI |
| 26 | Draws a rule on the rule canvas, compiles it and tries it on a sample | The canvas shows the result of the trial (4 canvas addresses have no Drill) | Functional API and GUI |
| 27 | Selects three Drills, archives them in one action, then brings one back | The three leave the list and the restored one returns (archive and bulk actions for 7 kinds of record have no Drill) | Functional API and GUI |
| 28 | Adds an external system on `connections.html`, tests the connection, opens `active-connections.html` | The test reports success or a clear failure and the connection is listed | GUI |
| 29 | Produces a Drill run report, downloads it, opens it, then deletes it | The file opens and matches the run; the report is gone after the delete | Functional API and GUI |
| 30 | Opens the Swagger portal and tries a read call; opens the agent monitor; exports rows from the database viewer and tries "clear" without permission | The portal lists every address and the call answers; the monitor shows live events; the export matches the rows shown and the clear is refused | Integration |

## How the numbers were produced

- Drills: the registered list was loaded and counted with a small script. No Drill was run.
- Pages: every `.html` file in the product's web folder was matched against the page each Drill opens.
- API: every address registered in the product's API source was matched against the calls in each Drill's steps and clean-up steps. A Drill counts as a "refusal" when the step expects the call to be turned away.
- Integration systems: each system's own addresses were read from its source and matched against Drill steps.
- Limits of this method: a Drill that reaches a page by clicking a menu, not by its address, is not counted for that page. Addresses the product builds in an unusual way could be missed. The SIT mirror was searched by text only.
- The scripts and their raw output are in `.tmp/coverage/` (not committed).
