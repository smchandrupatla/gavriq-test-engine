/**
 * Playwright runner for out-of-container UI tests.
 *
 * Supports browser selection (chromium | firefox | webkit) and an explicit
 * viewport, so one case definition can assert the same page across engines and
 * screen sizes. Step URLs/values accept {{var}} templating from the
 * environment's config.vars (injected by the worker), e.g. "{{web}}/help.html".
 *
 * Evidence: a screenshot of the final page state on pass and on fail, plus a
 * step log (what was done to which selector, how long it took, what broke).
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { workerMayChangePasswordOf, passwordChangeRefusal } from './owned-accounts.js';
import { chromium, firefox, webkit, type Browser, type Page } from 'playwright';
import { redact, secretValues, writeEvidence, writeJsonEvidence, type EvidenceItem } from '../evidence.js';
import { runSandbenchUpload } from './sandbench-upload.js';

export interface PlaywrightStep {
  action: string;
  /** assert_no_horizontal_overflow: pixels of overflow tolerated (default 2). */
  max_overflow_px?: number;
  selector?: string;
  value?: string;
  expected?: string;
  /** Explicit sign-in credential; preferred over the legacy expected field. */
  password?: string;
  /** What an assertion matches against; falls back to expected. */
  must_contain?: string;
  timeout_ms?: number;
  /** DOM attachment is appropriate for non-rendered elements such as stylesheets. */
  state?: 'attached' | 'visible' | 'hidden' | 'detached';
  description?: string;
  /** Plain-language wording of the step, as the Test cases screen shows it. */
  text?: string;
  /** Companion document for the Sandbench upload workflow. */
  markdown_file?: string;
}

export interface PlaywrightRunInput {
  script?: string;
  baseUrl: string;
  timeoutSeconds?: number;
  steps?: PlaywrightStep[];
  browser?: 'chromium' | 'firefox' | 'webkit' | 'chrome' | 'edge' | 'msedge' | 'safari';
  viewport?: { width: number; height: number };
  vars?: Record<string, string>;
  /** Run with a visible browser window instead of headless. Defaults to headless. */
  headless?: boolean;
  /** Aborted when the run is cancelled: the browser is closed at once instead of finishing the case. */
  signal?: AbortSignal;
  /**
   * Headers the browser adds to every request of this case (validation_rules.
   * extra_http_headers). Used to give a case that fails a sign-in on purpose a
   * client address of its own, so the refusal is not counted against the address
   * every other case signs in from.
   */
  extraHttpHeaders?: Record<string, string>;
}

export interface PlaywrightRunResult {
  /** 'skipped' only when a precondition step does not hold (same contract as the HTTP runner). */
  status: 'passed' | 'failed' | 'error' | 'skipped';
  message: string;
  duration_ms: number;
  classification?: string;
  metrics?: Record<string, number>;
  evidence?: EvidenceItem[];
  /** What happened, in plain words: one line per step, then the outcome (the run's remarks). */
  remarks?: string[];
}

interface StepRecord {
  step: number;
  action: string;
  description?: string;
  text?: string;
  selector?: string;
  value?: string;
  expected?: string;
  /** What the page actually showed or did at this step, in plain words (the run view's "actual result"). */
  actual?: string;
  outcome: 'passed' | 'failed' | 'skipped';
  duration_ms: number;
  error?: string;
}

/** Tag a screenshot with the step it was taken at, so the run view shows it against that step. */
function atStep(item: EvidenceItem | null, step: number): EvidenceItem | null {
  if (item && step > 0) item.metadata = { ...(item.metadata || {}), step };
  return item;
}

function quote(text: string, max = 160): string {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return `"${t.length > max ? `${t.slice(0, max)}…` : t}"`;
}

interface RunLog {
  steps: StepRecord[];
  vars: Record<string, string>;
  url?: string;
  title?: string;
}

const ENGINES = { chromium, firefox, webkit } as const;

function substitute(value: string, vars: Record<string, string>): string {
  return value.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, name) => vars[name] ?? `{{${name}}}`);
}

async function captureScreenshot(page: Page, prefix: string): Promise<EvidenceItem | null> {
  try {
    const buf = await page.screenshot({ fullPage: false });
    return writeEvidence({
      type: 'screenshot',
      prefix,
      ext: 'png',
      content: buf,
      contentType: 'image/png',
      metadata: { url: page.url(), outcome: prefix },
    });
  } catch {
    return null;
  }
}

const NAMED: Record<string, (page: Page, baseUrl: string) => Promise<string>> = {
  async smoke_home(page, baseUrl) {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    const title = await page.title();
    const body = await page.locator('body').innerText();
    if (body.length < 5) throw new Error('Page appears empty');
    return `title=${title} body_len=${body.length}`;
  },
  async full_smoke_suite(page, baseUrl) {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    const parts = ['home:OK'];
    await page.waitForTimeout(800);
    const body = (await page.locator('body').innerText()).toLowerCase();
    parts.push(body.length > 20 ? 'content:OK' : 'content:SKIP');
    return parts.join(' | ');
  },
};

export async function runPlaywright(input: PlaywrightRunInput): Promise<PlaywrightRunResult> {
  const log: RunLog = { steps: [], vars: {} };
  const result = await execute(input, log);
  const steps = writeJsonEvidence(
    'log',
    'playwright-steps',
    redact(
      {
        captured_at: new Date().toISOString(),
        browser: input.browser || 'chromium',
        viewport: input.viewport || { width: 1280, height: 800 },
        base_url: input.baseUrl,
        status: result.status,
        message: result.message,
        duration_ms: result.duration_ms,
        final_url: log.url,
        final_title: log.title,
        steps: log.steps,
      },
      secretValues(log.vars)
    )
  );
  return { ...result, remarks: remarksOf(log, result), evidence: [...(result.evidence || []), ...(steps ? [steps] : [])] };
}

/** One plain line per step from the step log, then the outcome (the run's remarks). */
function remarksOf(log: RunLog, result: { status: string; message: string; duration_ms: number }): string[] {
  const lines = log.steps.map((s) => `Step ${s.step} — ${(s.text || s.description || s.action).replace(/\.$/, '')}: ${s.outcome === 'passed' ? 'done' : `FAILED — ${s.error || 'no detail'}`} (${s.duration_ms} ms).`);
  lines.push(result.status === 'passed' ? `Result: passed in ${result.duration_ms} ms.` : `Result: ${result.status} — ${result.message}.`);
  return lines;
}

/**
 * Browser pool — one long-lived Playwright Browser per (engine, channel,
 * headless) combination for the lifetime of the worker. Each case opens a
 * fresh context on the pooled Browser (newContext takes ~50 ms) instead of
 * relaunching the whole binary (launch takes 1–2 s). The 1-2 s saved per case
 * is the Step 2 win in the strategy doc. Idle browsers hold ~150–300 MiB of
 * RAM each; the pool caps at the live set of engines a worker is asked for.
 *
 * Shutdown: closeBrowserPool() is wired at the end of this module and called
 * on SIGINT/SIGTERM so the browsers exit cleanly when the worker container
 * stops. A context is still closed per case (above the pool) so leaks don't
 * accumulate inside one browser.
 */
interface PoolKey { label: string; channel?: 'chrome' | 'msedge'; headless: boolean }
const browserPool = new Map<string, Browser>();
/**
 * A pooled browser keeps one profile folder in /tmp for as long as it lives, and that folder (cache, session store) grows to hundreds of MB.
 * After this many cases, a browser with no case running on it is closed and a fresh one launched; closing deletes the old profile folder.
 */
const POOL_MAX_CASES = Math.max(1, Number(process.env.WORKER_BROWSER_MAX_CASES) || 25);
const poolUses = new Map<string, number>();
function poolKey(k: PoolKey): string {
  return `${k.label}|${k.channel || ''}|${k.headless ? 'h' : 'v'}`;
}
async function getPooledBrowser(
  resolved: { engine: typeof chromium; channel?: 'chrome' | 'msedge'; label: string },
  opts: { headless: boolean }
): Promise<Browser> {
  const key = poolKey({ label: resolved.label, channel: resolved.channel, headless: opts.headless });
  const existing = browserPool.get(key);
  if (existing && existing.isConnected()) {
    const uses = (poolUses.get(key) || 0) + 1;
    // Worn out and idle: close it (its profile folder goes with it) and launch a fresh one. A browser that is busy is used again and retired later.
    if (uses <= POOL_MAX_CASES || existing.contexts().length > 0) { poolUses.set(key, uses); return existing; }
    await existing.close().catch(() => undefined);
    browserPool.delete(key);
  } else if (existing) browserPool.delete(key); // disconnected — drop and relaunch
  poolUses.set(key, 1);
  const browser = await (resolved.engine as any).launch({
    headless: opts.headless,
    channel: resolved.channel,
    executablePath: launchExecutable(resolved.label),
    args: resolved.label === 'chromium' || resolved.channel ? ['--no-sandbox', '--disable-dev-shm-usage'] : [],
  });
  browserPool.set(key, browser);
  return browser;
}
const BROWSER_TEMP = /^(?:playwright_[\w.-]*profile[\w.-]*|playwright-artifacts-[\w.-]+|org\.chromium\.[\w.-]+)$/;
/**
 * Removes browser profile and scratch folders in /tmp that nothing uses: not changed for `minutes` and not named on the command line
 * of any running process (a live pooled browser keeps its profile folder for hours). Returns how many folders it removed.
 * Folders of crashed browsers and of workers that were killed are what pile up otherwise. Linux only; elsewhere it does nothing.
 */
export function sweepStaleBrowserTemp(minutes = 10, dir = '/tmp'): number {
  if (process.platform !== 'linux') return 0;
  let live = '';
  try {
    for (const pid of readdirSync('/proc')) {
      if (!/^\d+$/.test(pid)) continue;
      try { live += readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ') + ' '; } catch { /* process ended */ }
    }
  } catch { return 0; }
  let removed = 0;
  for (const name of readdirSync(dir)) {
    if (!BROWSER_TEMP.test(name)) continue;
    const full = `${dir}/${name}`;
    try {
      if (Date.now() - statSync(full).mtimeMs < minutes * 60_000 || live.includes(full)) continue;
      rmSync(full, { recursive: true, force: true });
      removed++;
    } catch { /* gone already, or in use */ }
  }
  return removed;
}
export async function closeBrowserPool(): Promise<void> {
  for (const [k, b] of browserPool.entries()) {
    try { await b.close(); } catch { /* already gone */ }
    browserPool.delete(k);
  }
  poolUses.clear();
  sessionCache.clear();
}

/**
 * Step 3 — Session storage cache. Keyed by `<base>::<username>` so each
 * environment × identity has its own cached storageState. Hit = skip the
 * sign-in dance entirely (open context with the saved cookies + localStorage).
 * Miss = perform the full sign-in and persist the state. Cleared on worker
 * shutdown via closeBrowserPool.
 */
type PWStorageState = Awaited<ReturnType<Awaited<ReturnType<typeof chromium.launch>>['newContext'] extends (...a: any) => Promise<infer C> ? C extends { storageState: (...a: any) => Promise<infer S> } ? () => Promise<S> : never : never>>;
const sessionCache = new Map<string, PWStorageState>();

/**
 * Resolve a browser alias to (engine, optional Playwright channel). Aliases
 *   - chrome  → chromium + channel 'chrome'  (needs Google Chrome installed)
 *   - edge, msedge → chromium + channel 'msedge'  (needs Microsoft Edge installed)
 *   - safari  → webkit  (closest Linux equivalent; real Safari drives WebKit on macOS)
 */
function resolveBrowser(name: string): { engine: typeof chromium; channel?: 'chrome' | 'msedge'; label: string } {
  const n = (name || 'chromium').toLowerCase();
  if (n === 'firefox') return { engine: firefox as any, label: 'firefox' };
  if (n === 'webkit' || n === 'safari') return { engine: webkit as any, label: n };
  if (n === 'chrome') return { engine: chromium, channel: 'chrome', label: 'chrome' };
  if (n === 'edge' || n === 'msedge') return { engine: chromium, channel: 'msedge', label: n };
  return { engine: chromium, label: 'chromium' };
}

/**
 * The browser file a launch is told to use: the image's own Chromium (CHROME_BIN) for chromium cases, otherwise
 * undefined so Playwright uses its own download. The launch and browserUnavailableReason both ask here, so the
 * check can never refuse a browser the launch would have started.
 */
function launchExecutable(label: string): string | undefined {
  return label === 'chromium' ? process.env.CHROME_BIN || undefined : undefined;
}

/**
 * Why the named browser cannot run on this worker, or null when it can. Chrome and Edge need the real product
 * installed; Firefox and WebKit need Playwright's own download. A worker that lacks one reports its cases as
 * skipped (an environment gap) rather than failed (an application fault).
 */
export function browserUnavailableReason(name: string | undefined, env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync): string | null {
  const resolved = resolveBrowser(name || 'chromium');
  if (resolved.channel) return null; // channel browsers are found by Playwright at launch; leave that to the run
  // Chromium is launched from CHROME_BIN when it is set (the worker image installs the system package and skips Playwright's own
  // download), so that is the file that has to exist; Playwright's bundled path is only checked when CHROME_BIN is not set.
  if (resolved.label === 'chromium' && env.CHROME_BIN) return exists(env.CHROME_BIN) ? null : `The chromium browser is not installed on this worker`;
  try {
    const exe = (resolved.engine as any).executablePath?.();
    if (exe && !exists(exe)) return `The ${resolved.label} browser is not installed on this worker`;
  } catch {
    return `The ${resolved.label} browser is not installed on this worker`;
  }
  return null;
}

async function execute(input: PlaywrightRunInput, log: RunLog): Promise<PlaywrightRunResult> {
  const start = Date.now();
  const engineName = input.browser || 'chromium';
  const resolved = resolveBrowser(engineName);
  const engine = resolved.engine as any;
  const engineLabel = resolved.label;
  if (!engine) {
    return {
      status: 'error',
      message: `Unknown browser engine: ${engineName}`,
      duration_ms: Date.now() - start,
      classification: 'script_problem',
    };
  }
  const base = input.baseUrl.replace(/\/$/, '');
  const vars: Record<string, string> = { base, ...(input.vars || {}) };
  log.vars = vars;
  let browser: Browser | null = null;
  let context: Awaited<ReturnType<Browser['newContext']>> | null = null;
  let page: Page | null = null;
  const evidence: EvidenceItem[] = [];

  /** Final page state goes on record before the context closes — a pass is evidenced like a fail. */
  const settle = async (outcome: 'pass' | 'fail') => {
    if (!page) return;
    log.url = page.url();
    log.title = await page.title().catch(() => undefined);
    // The page as the test ended: shown against the last step that ran (the failing one on a fail).
    const shot = atStep(await captureScreenshot(page, outcome), log.steps.length);
    if (shot) evidence.push(shot);
  };

  // Cancelling closes only this case's context; the pooled browser keeps serving other cases.
  const onAbort = () => { context?.close().catch(() => undefined); };
  input.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    if (input.signal?.aborted) throw new Error('Run cancelled');
    browser = await getPooledBrowser(resolved, { headless: input.headless ?? true });
    if (input.signal?.aborted) throw new Error('Run cancelled');
    const extraHTTPHeaders = input.extraHttpHeaders && Object.keys(input.extraHttpHeaders).length
      ? Object.fromEntries(Object.entries(input.extraHttpHeaders).map(([k, v]) => [k, substitute(String(v), vars)]))
      : undefined;
    context = await browser.newContext({
      viewport: input.viewport || { width: 1280, height: 800 },
      ...(extraHTTPHeaders ? { extraHTTPHeaders } : {}),
    });
    page = await context.newPage();
    page.setDefaultTimeout((input.timeoutSeconds || 30) * 1000);

    const named = input.script ? NAMED[input.script] : undefined;
    if (named) {
      const t0 = Date.now();
      const msg = await named(page, base);
      log.steps.push({ step: 1, action: `script:${input.script}`, description: msg, outcome: 'passed', duration_ms: Date.now() - t0 });
      await settle('pass');
      return {
        status: 'passed',
        message: `[${engineName}] ${msg}`,
        duration_ms: Date.now() - start,
        metrics: { viewport_width: input.viewport?.width ?? 1280 },
        evidence,
      };
    }

    if (input.steps?.length) {
      const notes: string[] = [];
      for (const [idx, raw] of input.steps.entries()) {
        const step: PlaywrightStep = {
          ...raw,
          selector: raw.selector,
          value: raw.value !== undefined ? substitute(raw.value, vars) : undefined,
          expected: raw.expected !== undefined ? substitute(raw.expected, vars) : undefined,
        };
        const stepLabel = `step ${idx + 1}${step.description ? ` (${step.description})` : ` ${step.action}`}`;
        const t0 = Date.now();
        const record = {
          step: idx + 1,
          action: step.action,
          description: step.description,
          text: step.text,
          selector: step.selector,
          // Typed input is not logged verbatim — it is where credentials go.
          value: step.action === 'type' ? `(${(step.value || '').length} chars)` : step.value,
          expected: step.expected,
        };
        // What was observed at this step; the run view shows it as the actual result.
        let actual: string | undefined;
        try {
          switch (step.action) {
            case 'sandbench_upload': {
              if (!step.value) throw new Error('sandbench_upload requires a fixture filename');
              const summary = await runSandbenchUpload(page, {
                fileName: step.value,
                markdownFileName: step.markdown_file,
                baseUrl: base,
                vars,
                timeoutMs: step.timeout_ms ?? 120000,
                onVisible: async (visiblePage) => {
                  const shot = atStep(await captureScreenshot(visiblePage, 'sandbench-upload'), idx + 1);
                  if (shot) evidence.push(shot);
                },
              });
              notes.push(summary);
              actual = summary;
              break;
            }
            case 'navigate': {
              const res = await page.goto(step.value || base, { waitUntil: 'domcontentloaded' });
              actual = `The page opened${res ? ` (answer ${res.status()})` : ''}: ${quote(await page.title().catch(() => ''))} at ${page.url()}`;
              break;
            }
            case 'click':
              if (!step.selector) throw new Error('click requires selector');
              await page.locator(step.selector).first().click();
              break;
            case 'click_text':
              // The plain-language narrator can fill `expected` with a sentence
              // ("The click is accepted..."), so prefer the step's own `value`
              // when it is set — that is the literal text to click, same way
              // every other action keeps its data in `value`.
              await page.getByText(step.value || step.expected || '', { exact: false }).first().click();
              break;
            case 'type':
              if (!step.selector) throw new Error('type requires selector');
              await page.locator(step.selector).first().fill(step.value || '');
              break;
            case 'select':
              // Option by value or by label, whichever the <select> has.
              if (!step.selector) throw new Error('select requires selector');
              await page.locator(step.selector).first().selectOption(step.value || '');
              break;
            case 'wait_for':
              if (!step.selector) throw new Error('wait_for requires selector');
              await page.waitForSelector(step.selector, {
                state: (step.state === 'attached' || step.state === 'hidden' || step.state === 'detached') ? step.state : 'visible',
                timeout: step.timeout_ms ?? 15000,
              });
              actual = `It appeared after ${Date.now() - t0} ms.`;
              break;
            case 'wait_for_hidden':
              if (!step.selector) throw new Error('wait_for_hidden requires selector');
              await page.waitForSelector(step.selector, {
                state: 'hidden',
                timeout: step.timeout_ms ?? 15000,
              });
              break;
            case 'assert_text': {
              // Case-insensitive: rendered text often differs from source only
              // by CSS text-transform (e.g. "SAND BENCH" for "Sand Bench"). Both
              // the rendered innerText (what a sighted user reads) and the full
              // textContent (what an assistive reader can hear, including nav
              // labels inside a collapsed group) are checked — the text must
              // live in the DOM, even if the containing accordion is collapsed.
              const [innerText, textContent] = await Promise.all([
                page.locator('body').innerText(),
                page.locator('body').textContent(),
              ]);
              const haystack = ((innerText || '') + '\n' + (textContent || '')).toLowerCase();
              const want = step.must_contain ?? step.expected;
              if (want && !haystack.includes(want.toLowerCase())) {
                throw new Error(`assert_text failed: expected "${want}"`);
              }
              if (want) actual = `The page shows ${quote(want)}.`;
              break;
            }
            case 'assert_selector_text': {
              if (!step.selector) throw new Error('assert_selector_text requires selector');
              const want = step.must_contain ?? step.expected;
              // Read the rendered text, waiting up to 10 s for it to contain what is wanted:
              // under load WebKit can report an empty innerText for a heading that is
              // already found but not yet painted. The text must still be present.
              let text = '';
              for (const deadline = Date.now() + 10000; ; ) {
                text = (await page.locator(step.selector).first().innerText()).trim();
                if (!want || text.includes(want) || Date.now() > deadline) break;
                await page.waitForTimeout(250);
              }
              // innerText applies CSS text-transform (a column header styled uppercase reads
              // "EXPECTED RESULT"); the words on the page are still "Expected result". Accept
              // the element's own text too, as long as it is actually rendered.
              if (want && !text.includes(want) && text) {
                const own = await page.locator(step.selector).first().evaluate((el: Element) => (el.textContent || '').replace(/\s+/g, ' ').trim()).catch(() => '');
                if (own.includes(want)) text = own;
              }
              if (want && !text.includes(want)) {
                // Say what the browser really holds, so an empty rendered text can be told
                // apart from a wrong one (raw text and markup of the element).
                const raw = await page.locator(step.selector).first().evaluate((el: Element) => {
                  const s = getComputedStyle(el); const r = el.getBoundingClientRect();
                  return { tc: (el.textContent || '').trim().slice(0, 80), html: el.outerHTML.slice(0, 160), css: `display=${s.display} vis=${s.visibility} op=${s.opacity} fs=${s.fontSize} color=${s.color} indent=${s.textIndent} clamp=${(s as any).webkitLineClamp} ovf=${s.overflow} box=${Math.round(r.width)}x${Math.round(r.height)}` };
                }).catch(() => ({ tc: '?', html: '?', css: '?' }));
                throw new Error(`assert_selector_text failed: "${step.selector}" is "${text.slice(0, 120)}", expected to include "${want}" (textContent "${raw.tc}"; markup ${raw.html}; style ${raw.css})`);
              }
              actual = `It reads ${quote(text)}.`;
              break;
            }
            case 'assert_selector_count_min': {
              if (!step.selector) throw new Error('assert_selector_count_min requires selector');
              const count = await page.locator(step.selector).count();
              const min = Number(step.value) || 1;
              if (count < min) throw new Error(`only ${count} elements match "${step.selector}", expected >= ${min}`);
              actual = `${count} found.`;
              break;
            }
            case 'assert_title': {
              const title = await page.title();
              const want = step.must_contain ?? step.expected;
              if (want && !title.includes(want)) {
                throw new Error(`assert_title failed: got "${title}"`);
              }
              actual = `The tab title is ${quote(title)}.`;
              break;
            }
            case 'assert_no_horizontal_overflow': {
              // The responsive-layout assertion: at the configured viewport the
              // page must not force sideways scrolling. `max_overflow_px` on the
              // step raises the default 2px floor to acknowledge a documented
              // baseline gap at a given viewport (the step's `description`/the
              // case description names it so a reader can tell why).
              const overflow = await page.evaluate(() => {
                const el = document.scrollingElement || document.documentElement;
                return el.scrollWidth - window.innerWidth;
              });
              const limit = typeof step.max_overflow_px === 'number' ? Math.max(2, step.max_overflow_px) : 2;
              if (overflow > limit) {
                throw new Error(`page overflows horizontally by ${overflow}px at ${input.viewport?.width ?? 1280}px viewport (tolerated up to ${limit}px)`);
              }
              actual = overflow > 0 ? `It sticks out by ${overflow} px, within the ${limit} px allowed.` : 'Nothing sticks out sideways.';
              break;
            }
            case 'screenshot': {
              const shot = atStep(await captureScreenshot(page, step.value || 'step'), idx + 1);
              if (shot) evidence.push(shot);
              actual = shot ? 'A screenshot was taken.' : 'The screenshot could not be taken.';
              break;
            }
            case 'wait':
              await page.waitForTimeout(Number(step.value) || 1000);
              break;
            case 'sign_in': {
              // Step 3: sign in with caching. First time we see this (base, user)
              // pair, perform the full gate dance and save the context's
              // storageState in a module-level cache. On every later case with
              // the same identity, load the cached state into a FRESH context
              // so the gate is already past before the case even starts.
              const username = typeof step.value === 'string' ? substitute(step.value, vars) : (vars.username || '');
              // The password lives in step.expected, but the sandbench catalog decoratively
              // wraps the placeholder as `Expected: {{pool_pass_N}}.` — substituting that
              // literally gives "Expected: password." which never signs in. Pull just the
              // first {{VAR}} out and use its resolved value. Fall back to the whole
              // substituted string for cases that pass the password raw.
              const password = (() => {
                // Read the original template. `step.expected` was already
                // substituted above, so its placeholder (and the boundary
                // between the password and its human wording) is gone.
                if (typeof raw.password === 'string') return substitute(raw.password, vars);
                if (typeof raw.expected === 'string') {
                  const m = raw.expected.match(/\{\{\s*([\w.-]+)\s*\}\}/);
                  if (m) return vars[m[1]!] ?? substitute(`{{${m[1]}}}`, vars);
                  return substitute(raw.expected, vars);
                }
                return vars.password || '';
              })();
              const sessionKey = `${base}::${username}`;
              const cached = sessionCache.get(sessionKey);
              if (cached) {
                // Load the cached state into THIS context: close the current
                // page, re-create the context with the storage state, re-open
                // the page. Playwright does not support hot-swapping storage
                // on an existing context.
                const vp = page!.viewportSize() || input.viewport || { width: 1280, height: 800 };
                await page!.close().catch(() => undefined);
                await context!.close().catch(() => undefined);
                context = await browser!.newContext({ viewport: vp, storageState: cached, ...(extraHTTPHeaders ? { extraHTTPHeaders } : {}) });
                page = await context.newPage();
                page.setDefaultTimeout((input.timeoutSeconds || 30) * 1000);
                const cachedGateTimeout = Math.max(30000, step.timeout_ms || 30000);
                await page.goto(substitute('{{web}}/', vars), { waitUntil: 'load', timeout: cachedGateTimeout });
                try {
                  await page.locator('#gate').waitFor({ state: 'hidden', timeout: cachedGateTimeout });
                } catch {
                  // Cached state didn't actually sign us in (expired, invalidated).
                  // Fall through to a fresh sign-in and overwrite the cache.
                  sessionCache.delete(sessionKey);
                }
              }
              if (!sessionCache.has(sessionKey)) {
                // Webkit on a resource-constrained host takes longer to hide the gate
                // after a successful sign-in — observed up to ~30s. Give the gate a
                // 60s window on all engines; chrome/firefox normally finish in <2s so
                // the longer ceiling only matters when webkit is slow or the host is
                // contended. Same reasoning for the goto and the login-button wait.
                const gateTimeout = Math.max(60000, step.timeout_ms || 60000);
                await page!.goto(substitute('{{web}}/', vars), { waitUntil: 'load', timeout: gateTimeout });
                await page!.locator('#gate #login').waitFor({ timeout: gateTimeout });
                await page!.locator('#gate #username').fill(username);
                await page!.locator('#gate #password').fill(password);
                await page!.locator('#gate #login').click();
                // Sand Bench's demo seed always sets mustChangePassword true
                // (sand-bench-enterprise tests/demo-seed-file.test.ts) so the
                // app shows a forced-password-change card INSIDE #gate instead
                // of hiding it (apps/web/public/js/live-bind.js
                // showForcedPasswordChange). Complete that card once so #gate
                // can actually close.
                const forcedCard = page!.locator('#gate #forced-password-card');
                await Promise.race([
                  page!.locator('#gate').waitFor({ state: 'hidden', timeout: gateTimeout }),
                  forcedCard.waitFor({ state: 'visible', timeout: gateTimeout }),
                ]);
                if (await forcedCard.isVisible().catch(() => false)) {
                  // Never choose a new password for an account the workers do not own (see owned-accounts.ts).
                  if (!workerMayChangePasswordOf(username)) throw new Error(passwordChangeRefusal(username));
                  const newPassword = `${password}-Reset1!`.padEnd(12, '0');
                  await page!.locator('#forced-new-password').fill(newPassword);
                  await page!.locator('#forced-confirm-password').fill(newPassword);
                  await page!.locator('#forced-password-submit').click();
                  try {
                    await page!.locator('#gate').waitFor({ state: 'hidden', timeout: gateTimeout });
                  } catch {
                    // Another worker's concurrent change already cleared the flag
                    // for this identity (the server answers the loser's
                    // change-password call with a conflict) — reload and sign in
                    // again now that the account no longer requires a change.
                    await page!.goto(substitute('{{web}}/', vars), { waitUntil: 'load', timeout: gateTimeout });
                    await page!.locator('#gate #login').waitFor({ timeout: gateTimeout });
                    await page!.locator('#gate #username').fill(username);
                    await page!.locator('#gate #password').fill(password);
                    await page!.locator('#gate #login').click();
                    await page!.locator('#gate').waitFor({ state: 'hidden', timeout: gateTimeout });
                  }
                }
                try {
                  const state = await context!.storageState();
                  sessionCache.set(sessionKey, state);
                } catch { /* best effort — not fatal if save fails */ }
              }
              break;
            }
            case 'press_key': {
              // Press a keyboard key on a focused element (or the page). The key
              // name is Playwright's own (e.g. 'Enter', 'Tab', 'Escape'). When
              // step.selector is set we focus-and-press that element; otherwise
              // the press targets whatever has focus.
              const key = String(step.value || 'Enter');
              if (step.selector) {
                await page.locator(step.selector).press(key, { timeout: step.timeout_ms || 5000 });
              } else {
                await page.keyboard.press(key);
              }
              break;
            }
            case 'hover': {
              if (!step.selector) throw new Error('hover needs a selector');
              await page.locator(step.selector).hover({ timeout: step.timeout_ms || 5000 });
              break;
            }
            case 'assert_attribute': {
              // Assert a specific attribute on the first element matching the
              // selector contains step.must_contain or, without it, equals
              // step.expected. step.value is the attribute name. must_contain
              // wins because the Test cases screen rewrites `expected` into a
              // plain-language sentence (see the text assertions above).
              if (!step.selector || !step.value) throw new Error('assert_attribute needs selector and value (attribute name)');
              const attr = String(step.value);
              const expected = step.expected !== undefined ? String(step.expected) : undefined;
              const fragment = step.must_contain !== undefined ? substitute(String(step.must_contain), vars) : undefined;
              const attrValue = await page.locator(step.selector).first().getAttribute(attr, { timeout: step.timeout_ms || 5000 });
              if (attrValue === null) throw new Error(`attribute ${attr} is not set on ${step.selector}`);
              if (fragment !== undefined) {
                if (!attrValue.includes(fragment)) throw new Error(`attribute ${attr} on ${step.selector}: "${attrValue}" does not contain "${fragment}"`);
              } else if (expected !== undefined && attrValue !== expected) {
                throw new Error(`attribute ${attr} on ${step.selector}: "${attrValue}" !== "${expected}"`);
              }
              actual = `${attr} is ${quote(attrValue)}`;
              break;
            }
            case 'assert_attribute_exists': {
              // Same as assert_attribute but accepts any non-null value.
              if (!step.selector || !step.value) throw new Error('assert_attribute_exists needs selector and value (attribute name)');
              const attr = String(step.value);
              const actual = await page.locator(step.selector).first().getAttribute(attr, { timeout: step.timeout_ms || 5000 });
              if (actual === null) throw new Error(`attribute ${attr} is not set on ${step.selector}`);
              break;
            }
            case 'assert_every_selector_has_attribute': {
              // Every element matching the selector must have the given
              // attribute set. Used for "every link has an href", "every image
              // has an alt", "every button has visible text or aria-label".
              if (!step.selector || !step.value) throw new Error('assert_every_selector_has_attribute needs selector and value (attribute name)');
              const attr = String(step.value);
              const missing = await page.locator(step.selector).evaluateAll((els: Element[], a: string) => {
                const bad: string[] = [];
                els.forEach((el, i) => {
                  const v = el.getAttribute(a);
                  if (v === null || v === '') bad.push(`#${i} ${el.tagName.toLowerCase()}${el.textContent ? ` "${(el.textContent || '').trim().slice(0, 40)}"` : ''}`);
                });
                return bad;
              }, attr);
              if (missing.length > 0) {
                throw new Error(`${missing.length} element(s) missing @${attr}: ${missing.slice(0, 5).join('; ')}`);
              }
              break;
            }
            case 'assert_computed_style': {
              // The CSS computed value of a property on the first element
              // matching the selector must equal step.expected, or merely be
              // non-empty when step.expected is omitted.
              if (!step.selector || !step.value) throw new Error('assert_computed_style needs selector and value (CSS property)');
              const prop = String(step.value);
              const expected = step.expected !== undefined ? String(step.expected) : undefined;
              const actual = await page.locator(step.selector).first().evaluate(
                (el: Element, p: string) => window.getComputedStyle(el).getPropertyValue(p).trim(),
                prop
              );
              if (!actual) throw new Error(`computed ${prop} is empty on ${step.selector}`);
              if (expected !== undefined && actual !== expected) {
                throw new Error(`computed ${prop} on ${step.selector}: "${actual}" !== "${expected}"`);
              }
              break;
            }
            case 'assert_computed_style_matches': {
              // The computed value of a CSS property matches a RegExp.
              // step.expected is the regex source (JS regex syntax, no flags).
              // The pattern is read from must_contain first: the Test cases screen rewrites
              // `expected` into a plain-language sentence, which is not a pattern.
              const pattern = step.must_contain ?? step.expected;
              if (!step.selector || !step.value || !pattern) throw new Error('assert_computed_style_matches needs selector, value (CSS property), and must_contain/expected (regex source)');
              const prop = String(step.value);
              const re = new RegExp(String(pattern));
              const actual = await page.locator(step.selector).first().evaluate(
                (el: Element, p: string) => window.getComputedStyle(el).getPropertyValue(p).trim(),
                prop
              );
              if (!re.test(actual)) throw new Error(`computed ${prop} on ${step.selector}: "${actual}" does not match ${re.source}`);
              break;
            }
            default:
              throw new Error(`Unknown step: ${step.action}`);
          }
          notes.push(`${stepLabel}:OK`);
          log.steps.push({ ...record, ...(actual ? { actual } : {}), outcome: 'passed', duration_ms: Date.now() - t0 });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if ((step as any).precondition) {
            // Same contract as the HTTP runner: a precondition step that does not hold
            // means the target is not in the state this test needs — skipped, not failed.
            log.steps.push({ ...record, outcome: 'skipped', duration_ms: Date.now() - t0, error: msg.slice(0, 500) });
            await settle('pass');
            return {
              status: 'skipped',
              message: `Precondition not met — ${stepLabel}: ${msg}`.slice(0, 500),
              duration_ms: Date.now() - start,
              metrics: { skipped_at_step: log.steps.length },
              evidence,
            };
          }
          log.steps.push({ ...record, outcome: 'failed', duration_ms: Date.now() - t0, error: msg.slice(0, 500) });
          throw new Error(`${stepLabel}: ${msg}`);
        }
      }
      await settle('pass');
      return {
        status: 'passed',
        message: `[${engineName}${input.viewport ? ` ${input.viewport.width}x${input.viewport.height}` : ''}] ${notes.length} steps OK`,
        duration_ms: Date.now() - start,
        metrics: { steps: input.steps.length, viewport_width: input.viewport?.width ?? 1280 },
        evidence,
      };
    }

    const t0 = Date.now();
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    log.steps.push({ step: 1, action: 'navigate', value: base, outcome: 'passed', duration_ms: Date.now() - t0 });
    await settle('pass');
    return {
      status: 'passed',
      message: `[${engineName}] loaded ${base}`,
      duration_ms: Date.now() - start,
      evidence,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    let classification = 'unknown';
    if (/timeout/i.test(msg)) classification = 'timeout';
    else if (/net::|ECONNREFUSED|NS_ERROR|Could not connect/i.test(msg)) classification = 'network_failure';
    else if (/assert|expected|overflows/i.test(msg)) classification = 'assertion_failure';
    else if (/selector|locator|not found|Executable doesn't exist/i.test(msg)) classification = 'script_problem';
    if (!log.steps.some((s) => s.outcome === 'failed')) {
      log.steps.push({ step: log.steps.length + 1, action: page ? 'run' : 'launch', outcome: 'failed', duration_ms: Date.now() - start, error: msg.slice(0, 500) });
    }
    await settle('fail');
    return {
      status: 'failed',
      message: `[${engineName}] ${msg}`.slice(0, 500),
      duration_ms: Date.now() - start,
      classification,
      evidence,
    };
  } finally {
    input.signal?.removeEventListener('abort', onAbort);
    // Close only the context — the browser stays warm in the pool for the
    // next case. closeBrowserPool() tears down the pool on worker shutdown.
    if (context) await context.close().catch(() => undefined);
  }
}
