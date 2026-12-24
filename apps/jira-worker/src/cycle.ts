import { charCount, evaluateCloseGate, firstChars, stripTags } from './close-gate.js';
import { StageResultError } from './claude-run.js';
import { DeployStopError, EnvironmentFault, rebuildTargets, undeployable, type Deployer } from './deploy.js';
import { LOCAL_STACKS, localStackOf, stackOf, type CaseStatus, type Engine, type ListedEnvironment } from './engine.js';
import { casesWaitingOn } from './known-defects.js';
import { PICK_TIERS, TIER_WORDS, isEligible, knownKeys, needsGoAhead, rank, type Candidate, type ImpStatus, type PickTier } from './pick.js';
import { PLAN_SHOWN_MAX, type WorkerLabel } from './prompts.js';
import { ENGINE_FILES_RULE, TYPE_CHECK, engineFileRefusal, sanitizeSlug, type Exec, type FailedCheck, type PrStatus, type TypeCheckCommand } from './repos.js';
import {
  DescriptionChangedError,
  RecordTooLargeError,
  StageNotRunError,
  StageOutageError,
  buildPrText,
  type ReviewResult,
  type makeStages,
} from './stages.js';
import {
  advance,
  awaitingProof,
  current,
  skip,
  startIssue,
  type IssueRecord,
  type PrRecord,
  type RepoName,
  type Stage,
  type TestRecord,
  type WorkerState,
} from './state.js';

/**
 * The Jira worker's state machine: one unit of work per `runCycle` call, driven by the stage saved for each issue.
 *
 * The in-flight issue (`current(state)`) is resumed first. Otherwise merged issues get a proof-window pass when it can make
 * progress, and otherwise the next issue is picked. Each stage is one `case` of a switch on the saved stage, and every stage
 * change is saved at once, so a crash or restart carries on where the work stood: the same worktrees, the same branch, the
 * same pull requests, the same engine run.
 *
 * What the gate decides on are facts this code gathers itself: the changed files from `git diff` in each worktree, unit
 * test results from running the tests, catalogue results from the engine, PR states from GitHub and merge commits checked
 * against main. What a model run returns is a claim: its file list and test statuses are never used, and nothing from Jira
 * changes which stage comes next. The worker merges nothing; it waits a bounded time for the merge agents and parks
 * otherwise. Everything external comes in through `WorkerDeps`, so tests run it against fakes.
 *
 * Two kinds of failure are kept apart. An issue's failure is counted: three before the merge park it, and three of the
 * proof (merged onward) park it, each on its own counter. The machine's failure is never counted against an issue: a
 * refused rebuild, the engine or the local Sand Bench not answering, an engine image behind main, Claude saying nothing.
 * The cycle then waits (a saved time, 5 minutes doubling up to 60) and the fifth proof-environment fault in a row stops
 * the worker ('halted'); a rebuild that leaves the local Sand Bench not working stops it at once. The machine here is
 * what every issue needs. An environment only some cases name (the staging copy of the Test Engine) is not: when the
 * engine has it as not up, or it does not answer, that is the counted failure of the issue that needs it, so the other
 * issues go on and the worker never waits or stops for it.
 */

/** 'halted': the worker must stop itself; the reason is in `state.env.halted` (the loop prints it and exits with 1). */
export type CycleResult = 'idle' | 'worked' | 'stopped' | 'tripped' | 'halted';
type Step = CycleResult | 'continue';
type MaybePromise<T> = T | Promise<T>;

export type Stages = ReturnType<typeof makeStages>;

/** repos.ts with the checkout paths and the exec bound in (worker.ts does that). */
export interface CycleRepos {
  create(repo: RepoName, key: string, slug: string): MaybePromise<{ path: string; branch: string }>;
  remove(worktreePath: string): MaybePromise<boolean>;
  openPr(cwd: string, o: { title: string; body: string; branch: string; repo: RepoName }): MaybePromise<PrRecord>;
  prState(url: string): MaybePromise<PrStatus>;
  /** Publishes a later round's commits to a branch whose pull request already exists: a plain push, never forced. */
  pushBranch(cwd: string, branch: string): MaybePromise<void>;
  /** Brings a branch with an open pull request up to what GitHub has (the merge agent may have updated it there): fast-forward only. */
  pullBranch(cwd: string, branch: string): MaybePromise<void>;
  /** True when the newest completed run on main (of that workflow, when one is named) failed too. */
  baseChecksRed(prUrl: string, workflow: string | undefined): MaybePromise<boolean>;
  /** What the failed jobs of a GitHub Actions run wrote, whole (the cycle keeps the step that failed: `failedStepText`). */
  failedCheckLog(prUrl: string, runId: string): MaybePromise<string>;
  /** Given an issue worktree of that repository, never the real Sand Bench checkout. */
  onMain(repoPath: string, sha: string): MaybePromise<boolean>;
}

export interface KnownDefects {
  /** The text of scripts/link-known-defects.mjs. */
  read(): string;
  /** Removes the issue's lists in a small follow-up engine PR; null when there was nothing to remove. */
  releaseAndOpenPr(issueKey: string): Promise<PrRecord | null>;
}

export interface WorkerDeps {
  state: WorkerState;
  save(): void;
  stages: Stages;
  repos: CycleRepos;
  /** Runs git (diff, rev-parse), the unit tests and the type check in an issue worktree. */
  exec: Exec;
  /** The type check of each repository before a pull request (null: it has none). Default: `TYPE_CHECK` in repos.ts. */
  typeCheck?: Readonly<Record<RepoName, TypeCheckCommand | null>>;
  engine: Engine;
  deploy: Pick<Deployer, 'windowOpen' | 'deployLocal' | 'registerCatalogue' | 'checkCatalogue'>;
  /** The same quiet-queue check the deployer uses; registerCatalogue neither takes the lock nor waits for quiet. */
  quietQueue(): Promise<boolean>;
  /** True when the engine and the local Sand Bench (api and web) answer their health checks; asked before anything is rerun. */
  environmentOk(): Promise<boolean>;
  /**
   * True when the environment at that address answers its own health check (`<baseUrl>/health`). `environmentOk` covers
   * the engine and the local Sand Bench only; a run on an environment that is not its application's default (the staging
   * copy of the Test Engine) asks this as well, with the address the engine's list of environments gives. A no is the
   * counted failure of the issue that needs that environment, never an environment fault.
   */
  environmentAnswers(baseUrl: string): Promise<boolean>;
  /**
   * Queues the cases on the engine's existing case-fix path (a run with the fixer on) on the application and the
   * environment the cases belong to; returns the run id.
   */
  queueCaseFix(caseKeys: string[], app: string, env: string): Promise<string>;
  knownDefects: KnownDefects;
  impStatus(ref: string): ImpStatus;
  stopRequested(): boolean;
  /** Fed by the runner worker.ts gives the stages; tripped after three empty Claude failures in a row. */
  breaker: { readonly tripped: boolean };
  now(): Date;
  /** How long the worker waits for every PR of an issue to be merged before it parks the issue. */
  mergeWaitMin: number;
  waitMs(ms: number): Promise<void>;
  /** `--stories auto`: Stories and Features that are not security-sensitive run without worker-go. */
  storiesAuto: boolean;
  /** The owner's Jira account id (issues assigned to anyone else are left alone). */
  me?: string;
  /** How long one engine run may take. Default 90 minutes. */
  runWaitMin?: number;
  /** Time between two looks at the PRs. Default 5 minutes. */
  mergePollMs?: number;
  log?(line: string): void;
  /**
   * Takes the values of the engine's `.env` out of a text (the rule the log uses). Every reason for a failed attempt or
   * a park goes through it before it is posted to Jira or saved. Default: the text as it is.
   */
  mask?(text: string): string;
}

const MAX_ATTEMPTS = 3;
const MAX_DIFF_ROUNDS = 2;
/**
 * How much of the failed checks' logs the next implement round is given: the end of the step that failed in each
 * (`failedStepText`), this many characters in all (two pull requests that failed at once share it). With at most `FAILED_CHECKS_NAMED` check names for each pull
 * request, the notes of a failed check fit whole beside the part of the plan a later round keeps (`planForRound`).
 */
const FAILED_LOG_CHARS = 3000;
/** How many failed checks of one pull request are named; the rest are counted (a job matrix can fail fifty at once). */
const FAILED_CHECKS_NAMED = 10;
/** This many proof-environment faults in a row stop the worker. */
const MAX_ENV_FAULTS = 5;
/** The wait after an environment fault: 5 minutes, doubled for each further one in a row, at most 60. */
const BACKOFF_FIRST_MIN = 5;
const BACKOFF_MAX_MIN = 60;
/** The wait after a Claude run that said nothing (the circuit breaker stops the worker at three in a row). */
const OUTAGE_BACKOFF_MIN = 5;
/** The stages of the proof: their failed attempts are counted apart from those before the merge. */
const PROOF_STAGES: ReadonlySet<Stage> = new Set<Stage>(['merged', 'deployed', 'proved']);
const DEFAULT_RUN_WAIT_MIN = 90;
const DEFAULT_MERGE_POLL_MS = 5 * 60_000;

/** A catalogue file registerCatalogue can roll out: directly inside the catalogue folder. */
const CATALOGUE_FILE = /^apps\/api\/src\/catalog\/[^/]+\.(?:ts|json)$/;
/** Sand Bench test files (unit and integration tests, SIT cases). */
const SAND_BENCH_TEST = /^(?:tests\/|sit\/cases\/)/;
/**
 * What an already-fixed Bug's regression-test PR may touch in Sand Bench: tests, SIT, specs, markdown anywhere, and docs
 * outside docs/api (the api serves those files, so they are production content).
 */
const TEST_ONLY_ALLOWED = /^(?:tests\/|sit\/|improvements\/|docs\/(?!api\/))|\.md$/i;
// What the engine side may touch is one list for every kind of work: `engineFileRefusal` in repos.ts (R74).

/**
 * The part of an issue's record that belongs to one repository: its changed files (the deleted ones among them), what
 * it deletes, its tests with the results the worker's own checks gave, and for the test engine the cases.
 */
interface RepoFacts {
  files: string[];
  deleted: string[];
  tests: TestRecord[];
  catalogueFiles?: string[];
  newCaseKeys?: string[];
  droppedKeys?: string[];
}

/**
 * A run the worker queued on the engine and saved before waiting for it: its id, the cases it holds, and the application
 * and environment it was queued on. A run saved without the last two was queued by the code before the worker asked the
 * engine which application a case belongs to: that code queued every run on the local Sand Bench. `url` is saved only
 * for a run on an environment that is not its application's default, when the engine's list gave that environment an
 * address: it is where the environment's own health is asked after the wait, also by a worker that restarted meanwhile.
 */
interface QueuedRun {
  id: string;
  keys: string[];
  app?: string;
  env?: string;
  url?: string;
}

/**
 * The runs of one step as they are saved. A run is for one application and one environment, so cases of two
 * applications, or of two environments of one application, need two runs. One run is saved as the single object it
 * always was (a record the earlier code saved reads the same way); only several runs are saved as a list. Always read
 * through `runsOf`, written through `toSave`.
 */
type SavedRuns = QueuedRun | QueuedRun[];

const runsOf = (runs: SavedRuns | undefined): QueuedRun[] => (Array.isArray(runs) ? runs : runs ? [runs] : []);
const toSave = (runs: QueuedRun[]): SavedRuns | undefined => (runs.length > 1 ? runs : runs[0]);

/** What the record says a new case is run with before the proof has run it: the proof writes where it really ran. */
const HOW_BEFORE_PROOF = 'an engine run on the local stack of its application';

/**
 * Where a saved run ran, in the words of the record: the name the table gives its application and environment. A run
 * saved without an application ran on the local Sand Bench (see `QueuedRun`), and one saved with an application and no
 * environment is named as that application's default.
 */
function stackNameOf(run: { app?: string; env?: string }): string {
  if (run.app === undefined) return 'the local Sand Bench';
  if (run.env === undefined) return localStackOf(run.app)?.name ?? `the local environment of ${run.app}`;
  return stackOf(run.app, run.env)?.name ?? `the environment ${run.env} of ${run.app}`;
}

/**
 * The cases of one application that run on one environment. `url` is set only for an environment that is not the
 * application's default, when the engine's list gave it an address (see `QueuedRun`).
 */
interface Place {
  app: string;
  env: string;
  keys: string[];
  url?: string;
}

/** A place as it is saved once its run is queued. */
const queuedOn = (id: string, p: Place): QueuedRun => ({ id, keys: p.keys, app: p.app, env: p.env, ...(p.url === undefined ? {} : { url: p.url }) });

/**
 * What the worker keeps about an issue between cycles, saved in the record's `review` field (state.ts gives the record no
 * other free field). Facts the worker observed and its own bookkeeping only; Jira text appears only as the issue fields the
 * stages need again (key, type, summary, labels).
 */
interface Saved {
  issue?: Omit<Candidate, 'labels'>;
  /** The labels the last stage verified: the next stage's "before" list. */
  labels?: string[];
  result?: ReviewResult;
  /**
   * 2 once the code found the description still incomplete after the first review: the next review is the second and last
   * round, told the labels in `missing`. Still incomplete after it, the issue is parked for the owner.
   */
  reviewRound?: number;
  missing?: string[];
  /** The slug of the first worktree, reused on every later createWorktree so the branch never changes. */
  slug?: string;
  branches?: Partial<Record<RepoName, string>>;
  engineFiles?: string[];
  /** Case keys the implement run reported that its diff does not add: never counted. */
  droppedKeys?: string[];
  /** Test or catalogue files the change deletes (a failure of the checks before the PR). */
  deletedTests?: string[];
  /** Every file the change deletes, per repository: still changed files, but never counted as a test that proves anything. */
  deleted?: { sandBench: string[]; engine: string[] };
  implemented?: boolean;
  approved?: boolean;
  /** What the next implement round must change (the diff review's notes, the local checks' failures). */
  notes?: string;
  prWaitFrom?: string;
  /**
   * Per pull request (its URL): the head commit whose failed check already sent the issue back to the implement step, so
   * the same failure is never counted twice. `--retry` clears it.
   */
  handledFailSha?: Record<string, string>;
  /**
   * Per repository: what the record held for it when its branch was last published (its pull request opened, or a later
   * round pushed to it). A round whose commits never reach GitHub, because the pull request was merged while it ran,
   * is taken out of the record again with this: the record names what is on main, never commits that were dropped.
   */
  pushed?: Partial<Record<RepoName, RepoFacts>>;
  /**
   * Per repository: true from the start of a round in a worktree whose pull request exists until that round is pushed.
   * While it is true the worktree may hold commits GitHub never got. `--retry` keeps it.
   */
  roundNotPushed?: Partial<Record<RepoName, boolean>>;
  /** What the proof pass rebuilt, what it could not deploy, and the Sand Bench main commit right after the rebuild. */
  deploy?: { deployed: string[]; undeployable: string[]; sha?: string };
  registered?: boolean;
  /** The gated run or runs (one per application), each saved as soon as it is queued: see `SavedRuns`. */
  run?: SavedRuns;
  /** Linked cases still to rerun at proved (after the gated run is saved, before the record is posted). */
  linkedPending?: string[];
  /** The linked cases' own runs, saved before they are waited for so a restart waits for them instead of queueing them again. */
  linkedRun?: SavedRuns;
  linked?: Record<string, string>;
  followUpNote?: string;
  recordPosted?: boolean;
  /** Set right before the worker's own close run starts (cleared when that run was refused): see closeIfProven. */
  closeStarted?: boolean;
  pendingPark?: { reason: string; labels: WorkerLabel[] };
  /** Set by `--retry`: the issue's first step is `resumeRetried` (its worktrees again, a comment that it carries on). */
  retried?: { at: string; to: Stage };
}

// ---------------------------------------------------------------- bookkeeping

const saved = (r: IssueRecord): Saved => (r.review ?? {}) as Saved;
const unique = <T>(xs: T[]): T[] => [...new Set(xs)];

function errText(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 800 ? `${line.slice(0, 799)}…` : line;
}

function log(d: WorkerDeps, line: string): void {
  d.log?.(line);
}

function recOf(d: WorkerDeps, key: string): IssueRecord {
  const r = d.state.issues[key];
  if (!r) throw new Error(`${key}: no saved progress`);
  return r;
}

/**
 * Moves the issue to `stage` (or keeps it), merges `bag` into its saved bookkeeping, and saves at once. A change of stage
 * is one line in the log, `KEY: <old> → <new>`: the log of the first live run showed only the pick and the merge, and
 * the stages in between stood in the state file only. The line holds the key and two stage names, nothing from Jira
 * or from a run; a step that keeps the stage writes none.
 */
function put(d: WorkerDeps, key: string, stage: Stage, patch: Partial<IssueRecord> = {}, bag: Partial<Saved> = {}): IssueRecord {
  const r = recOf(d, key);
  const next = advance(d.state, key, stage, { ...patch, review: { ...saved(r), ...bag } as Record<string, unknown> });
  d.save();
  if (r.stage !== stage) log(d, `${key}: ${r.stage} → ${stage}`);
  return next;
}

/** The issue as the stages need it, with the labels the last stage verified. */
function candidateOf(r: IssueRecord): Candidate {
  const s = saved(r);
  const i = s.issue;
  return {
    key: r.key,
    type: i?.type ?? r.type,
    priority: i?.priority ?? '',
    created: i?.created ?? '',
    summary: i?.summary ?? '',
    ...(i && i.assignee !== undefined ? { assignee: i.assignee } : {}),
    labels: [...(s.labels ?? [])],
  };
}

function issueFields(c: Candidate): Omit<Candidate, 'labels'> {
  return { key: c.key, type: c.type, priority: c.priority, created: c.created, summary: c.summary, ...(c.assignee !== undefined ? { assignee: c.assignee } : {}) };
}

/** A label change by a stage: the verified list becomes the next stage's "before". */
function labelsDone(d: WorkerDeps, key: string, labels: string[]): void {
  put(d, key, recOf(d, key).stage, {}, { labels });
}

// ---------------------------------------------------------------- the environment

/**
 * How long a saved back-off still has to run, in ms; 0 when there is none. One that lies further ahead than the longest
 * back-off cannot be real (a clock that jumped, a damaged file) and is not obeyed.
 */
export function backoffLeftMs(state: WorkerState, now: Date): number {
  const left = Date.parse(state.env?.backoffUntil ?? '') - now.getTime();
  return Number.isFinite(left) && left > 0 && left <= BACKOFF_MAX_MIN * 60_000 ? left : 0;
}

/** The worker stops itself: the reason is saved for the loop (which prints it and exits with 1) and for `--status`. */
function halt(d: WorkerDeps, reason: string): CycleResult {
  d.state.env = { faults: 0, halted: { at: d.now().toISOString(), reason } };
  d.save();
  log(d, `the worker stops itself: ${reason}`);
  return 'halted';
}

/**
 * The machine failed, not an issue: the proof environment every issue needs (a refused rebuild, the engine or the local
 * Sand Bench down, an engine image behind main), or a step that threw an `EnvironmentFault` (the review's engine
 * reference worktree). Nothing is counted against an issue. The cycle waits (5 minutes, doubled for each further fault
 * in a row, at most 60) and the fifth fault in a row stops the worker with the reason. One count for all of them: it
 * ends when a rebuild works or a rerun reaches `proved` (`environmentWorked`), not when the step that failed works
 * again. An environment only some cases name (the staging copy of the Test Engine) is never a fault here: it is down
 * for the issues that need it only, so it must not make the worker wait or stop (see `ownEnvironmentOk`).
 */
function environmentFault(d: WorkerDeps, why: string): CycleResult {
  const faults = (d.state.env?.faults ?? 0) + 1;
  if (faults >= MAX_ENV_FAULTS) {
    return halt(d, `${MAX_ENV_FAULTS} environment faults in a row, so the worker stops until the owner has looked. No attempt was counted against an issue. The last fault: ${why}`);
  }
  const minutes = Math.min(BACKOFF_FIRST_MIN * 2 ** (faults - 1), BACKOFF_MAX_MIN);
  d.state.env = { faults, backoffUntil: new Date(d.now().getTime() + minutes * 60_000).toISOString(), reason: why };
  d.save();
  log(d, `environment fault ${faults} of ${MAX_ENV_FAULTS} (no attempt is counted against an issue): ${why}. Waiting ${minutes} minutes.`);
  return 'idle';
}

/** A proof step worked: the run of faults is over (and a stop the worker made itself is history). */
function environmentWorked(d: WorkerDeps): void {
  if (!d.state.env) return;
  delete d.state.env;
  d.save();
}

/**
 * A Claude run started and said nothing: not the issue's failed attempt. The cycle waits a little and takes the same step
 * again; the circuit breaker stops the worker when it happens three times in a row.
 */
function outage(d: WorkerDeps, e: unknown): CycleResult {
  if (d.breaker.tripped) return 'tripped';
  d.state.env = { ...(d.state.env ?? { faults: 0 }), backoffUntil: new Date(d.now().getTime() + OUTAGE_BACKOFF_MIN * 60_000).toISOString(), reason: errText(e) };
  d.save();
  log(d, `Claude did not answer (no attempt is counted against an issue): ${errText(e)}. Waiting ${OUTAGE_BACKOFF_MIN} minutes.`);
  return 'idle';
}

async function environmentOk(d: WorkerDeps): Promise<boolean> {
  try {
    return (await d.environmentOk()) === true;
  } catch (e) {
    log(d, `the environment check failed: ${errText(e)}`);
    return false;
  }
}

/**
 * Whether the environment a place or a saved run is on answers its own health check. Only an environment that is not
 * its application's default has an address to ask (`url`); without one the check cannot tell and says yes, so what
 * follows is what it was before this check existed. A no is never an environment fault: the engine tears a stack it
 * looks after down when nothing has used it for a while, and the worker does not bring it up, so a wait or a stop for
 * it would hold back every issue that does not need it. In the gated run a no is the issue's counted attempt (`rerun`);
 * for the linked cases it leaves them "not run" (`rerunLinked`).
 */
async function ownEnvironmentOk(d: WorkerDeps, at: { url?: string }): Promise<boolean> {
  // Read from the saved state as well, so what is not a text with something in it is no address either.
  if (typeof at.url !== 'string' || at.url === '') return true;
  try {
    return (await d.environmentAnswers(at.url)) === true;
  } catch (e) {
    log(d, `the health check of an environment failed: ${errText(e)}`);
    return false;
  }
}

/**
 * How a failed attempt names an environment of its own that does not answer: what the table calls it, its key, the
 * address its health check was asked at, and who brings it up again.
 */
function notAnswering(at: { app?: string; env?: string; url?: string }, what: string): string {
  const how = at.app !== undefined && at.env !== undefined ? stackOf(at.app, at.env)?.deploy : undefined;
  const asked = typeof at.url === 'string' && at.url !== '' ? `, asked at ${at.url}/health` : '';
  return `${stackNameOf(at)} (environment ${at.env ?? 'not recorded'}${asked}) ${what}${how ? `. The worker does not start it; a person does, with: ${how}` : ''}`;
}

// ---------------------------------------------------------------- failures and parking

/** `text` without the secrets the wiring knows (the log's rule); a mask that fails leaves nothing of the text to post. */
function masked(d: WorkerDeps, text: string): string {
  if (!d.mask) return text;
  try {
    return d.mask(text);
  } catch {
    return 'the reason could not be cleared of secrets, so it is not given here; see the worker log';
  }
}

/**
 * Parks the issue: a comment and the label(s), then the stage `parked` and the worktrees removed. The park is saved as
 * pending first, so a refused comment run retries the park itself next time, not the work before it. A comment that fails
 * otherwise does not keep the issue in flight: it is parked here anyway and the reason says the comment is missing.
 */
async function park(d: WorkerDeps, key: string, why: string, labels: WorkerLabel[]): Promise<CycleResult> {
  // A reason often quotes what a command or a run printed: no `.env` value may reach Jira or the saved state with it.
  const reason = masked(d, why);
  const r = put(d, key, recOf(d, key).stage, {}, { pendingPark: { reason, labels } });
  // A note while the issue is at 'picked' may follow a review run that already added worker-reviewed.
  const add = unique([...labels, ...(r.stage === 'picked' ? (['worker-reviewed'] as const) : [])]);
  // A failed close may have left worker-done on an issue that is not Done: a parked issue must not carry it.
  const remove: WorkerLabel[] = (saved(r).labels ?? []).includes('worker-done') ? ['worker-done'] : [];
  let missing = '';
  try {
    const out = await d.stages.note(candidateOf(r), {
      comment: `the worker has stopped working on ${key} and labelled it ${labels.join(' and ')}: ${reason}`,
      addLabels: add,
      ...(remove.length ? { removeLabels: remove } : {}),
    });
    labelsDone(d, key, out.labels);
  } catch (e) {
    if (e instanceof StageNotRunError) return 'idle';
    if (d.breaker.tripped) return 'tripped';
    // Claude said nothing: the park stays due and is taken up again after the wait.
    if (e instanceof StageOutageError) return outage(d, e);
    missing = ` (the Jira comment and label could not be confirmed: ${errText(e)})`;
    log(d, `${key}: the parking comment failed: ${errText(e)}`);
  }
  // The stage it stood at is kept: `--retry` puts the issue back there.
  put(d, key, 'parked', { parkedReason: `${reason}${missing}`, parkedFrom: r.stage }, { pendingPark: undefined });
  await removeWorktrees(d, key);
  log(d, `${key}: parked: ${reason}`);
  return 'worked';
}

/**
 * One failed attempt: counted, and commented on the issue (which stays as it is: In Progress once claimed). The third parks
 * it with `worker-parked`. The proof (merged onward) has a counter of its own, so the attempts an issue used before its
 * merge leave it all three for the proof. `bag` carries what the next attempt needs (for example the notes for the next
 * implement round).
 */
async function failAttempt(d: WorkerDeps, key: string, why: string, stage?: Stage, bag: Partial<Saved> = {}): Promise<CycleResult> {
  const reason = masked(d, why);
  const before = recOf(d, key);
  const to = stage ?? before.stage;
  const proof = PROOF_STAGES.has(to);
  const attempts = (proof ? (before.proofAttempts ?? 0) : before.attempts) + 1;
  const r = put(d, key, to, proof ? { proofAttempts: attempts } : { attempts }, bag);
  const what = proof ? 'proof attempt' : 'attempt';
  log(d, `${key}: ${what} ${attempts} of ${MAX_ATTEMPTS} failed: ${reason}`);
  if (attempts >= MAX_ATTEMPTS) return park(d, key, `${MAX_ATTEMPTS} ${what}s failed; the last one: ${reason}`, ['worker-parked']);
  try {
    const out = await d.stages.note(candidateOf(r), {
      comment: `${what} ${attempts} of ${MAX_ATTEMPTS} on ${key} did not succeed, so the worker will try again. What went wrong:\n${reason}`,
      addLabels: r.stage === 'picked' ? ['worker-reviewed'] : [],
    });
    labelsDone(d, key, out.labels);
  } catch (e) {
    if (d.breaker.tripped) return 'tripped';
    log(d, `${key}: the comment about the failed attempt could not be posted: ${errText(e)}`);
  }
  return 'worked';
}

/**
 * A stage threw: what that means for the issue. Nothing here rethrows, so one issue can never crash the loop. `bag` is
 * saved with the failed attempt and only with it: where nothing is counted (the hourly limit, a tripped breaker, an
 * outage, an environment fault) and where the issue is parked for another reason, the saved bookkeeping stays as it is.
 */
async function failure(d: WorkerDeps, key: string, e: unknown, where: string, bag: Partial<Saved> = {}): Promise<CycleResult> {
  if (e instanceof StageNotRunError) return 'idle'; // the hourly limit: try later, count nothing
  if (d.breaker.tripped) return 'tripped'; // Claude itself is not working: not this issue's attempt
  if (e instanceof StageOutageError) return outage(d, e); // one run that said nothing: wait, count nothing
  // The machine was not ready for the step (the review's engine reference worktree could not be made or brought to
  // origin/main): the issue stays at its stage with nothing counted, and the wait and the fifth-in-a-row stop apply.
  if (e instanceof EnvironmentFault) {
    return environmentFault(d, masked(d, `the work on ${key} (at "${where}") could not go on, for a reason that is the machine's and not the issue's: ${errText(e)}`));
  }
  if (e instanceof DescriptionChangedError) {
    return park(
      d,
      key,
      'the description may have changed while the worker edited it; check it. The review could not confirm that the original text is still the start of the description (this can be a false alarm). The worker leaves the issue alone until the owner has looked.',
      ['needs-owner'],
    );
  }
  if (e instanceof RecordTooLargeError) {
    return park(d, key, `the closing record for ${key} is too long for one Jira comment even in its shortest form, so it cannot be posted: ${errText(e)}`, ['worker-parked']);
  }
  return failAttempt(d, key, `the ${where} step failed: ${errText(e)}`, undefined, bag);
}

async function removeWorktrees(d: WorkerDeps, key: string): Promise<void> {
  const r = recOf(d, key);
  for (const path of Object.values(r.worktrees)) {
    if (!path) continue;
    try {
      if (!(await d.repos.remove(path))) log(d, `${key}: the worktree ${path} was not removed; it is left for the operator`);
    } catch (e) {
      log(d, `${key}: the worktree ${path} could not be removed (${errText(e)}); it is left for the operator`);
    }
  }
  put(d, key, recOf(d, key).stage, { worktrees: {} });
}

// ---------------------------------------------------------------- --retry: a parked issue put back to work

/** Where `--retry` puts an issue back, by the stage it was parked at. Before any code was written the review runs again. */
const RETRY_TO: Partial<Record<Stage, Stage>> = {
  picked: 'picked',
  reviewed: 'picked',
  claimed: 'implementing',
  implementing: 'implementing',
  'pr-open': 'pr-open',
  merged: 'merged',
  deployed: 'deployed',
  proved: 'proved',
};
const RETRY_WORDS: Partial<Record<Stage, string>> = {
  picked: 'the review',
  implementing: 'the implementation',
  'pr-open': 'the wait for its pull request to be merged',
  merged: 'the proof on the rebuilt local Sand Bench',
  deployed: 'the reruns on the rebuilt local Sand Bench',
  proved: 'the closing check',
};
/** Stages that work in the issue's worktrees (parking removed them). */
const NEEDS_WORKTREES: ReadonlySet<Stage> = new Set<Stage>(['implementing', 'pr-open', 'merged', 'deployed', 'proved']);
const PARK_LABELS: readonly string[] = ['worker-parked', 'needs-owner'];

export interface RetryOutcome {
  ok: boolean;
  /** What happened, or why nothing was changed, in words for the operator. */
  message: string;
  from?: Stage;
  to?: Stage;
}

/**
 * `--retry KEY`: puts a parked issue back at the stage it was parked at, with both attempt counters at zero. Changes the
 * saved state only (the caller holds the lock and saves); nothing is written to Jira. The two park labels are taken out of
 * the saved label list, because the owner removes them in Jira: the worker never removes `worker-parked` itself. An issue
 * that is not parked, or was parked without a note of its stage, is refused and left exactly as it is.
 */
export function retryParked(state: WorkerState, key: string, now: Date): RetryOutcome {
  const r = state.issues[key];
  if (!r) return { ok: false, message: `${key}: nothing is recorded for it, so there is nothing to put back` };
  if (r.stage !== 'parked') return { ok: false, message: `${key} is not parked (it is at stage ${r.stage}), so it is left as it is` };
  const from = r.parkedFrom;
  const to = from ? RETRY_TO[from] : undefined;
  if (!from || !to) {
    return { ok: false, message: `${key} was parked without a note of the stage it was at, so it cannot be put back there; use --forget ${key} to start it over` };
  }
  const s = saved(r);
  const bag: Saved = { ...s, labels: (s.labels ?? []).filter((l) => !PARK_LABELS.includes(l)), retried: { at: now.toISOString(), to } };
  delete bag.pendingPark;
  // A check that still fails on the issue's pull request is work again, with the new attempts.
  delete bag.handledFailSha;
  if (to === 'picked') {
    // A fresh first review round: the issue may have changed since it was parked.
    delete bag.reviewRound;
    delete bag.missing;
  }
  if (to === 'implementing') {
    // Three more attempts start with a new implement round on the branch as it is.
    bag.implemented = false;
    bag.approved = false;
  }
  // The wait for the merge agents starts over: a pull request merged since the park is seen at the first look.
  if (to === 'pr-open') bag.prWaitFrom = now.toISOString();
  // No engine run of before the park is waited for again: what it would give is as old as the park, and the build it
  // ran on may be gone. The reruns queue every case afresh. At `proved` the gated results are in the record already and
  // nothing reads the engine through `run` again, so it stays as the name "Verified on" gives that run; only the
  // linked cases' runs, which would still be waited for, go.
  if (to === 'merged' || to === 'deployed') delete bag.run;
  if (to === 'merged' || to === 'deployed' || to === 'proved') delete bag.linkedRun;
  const next: IssueRecord = { ...r, stage: to, attempts: 0, proofAttempts: 0, updatedAt: now.toISOString(), review: bag as Record<string, unknown> };
  delete next.parkedReason;
  state.issues[key] = next;
  return { ok: true, from, to, message: `${key}: put back to ${RETRY_WORDS[to] ?? to} (it was parked at stage ${from}); both attempt counters are at zero` };
}

/**
 * The first step for an issue the owner put back with `--retry`: its worktrees again (parking removed them; the branches
 * are still there, so each comes back on its own branch), then a comment that the worker carries on. That comment is also
 * the check that the labels in Jira are what the saved list says: when they are not (a park label still on the issue),
 * the issue is parked again at once instead of failing later, at the close.
 */
async function resumeRetried(d: WorkerDeps, key: string): Promise<Step> {
  const r = recOf(d, key);
  const s = saved(r);
  if (NEEDS_WORKTREES.has(r.stage)) {
    const slug = s.slug ?? sanitizeSlug(candidateOf(r).summary);
    for (const repo of s.result?.repos ?? []) {
      if (recOf(d, key).worktrees[repo]) continue;
      const made = await d.repos.create(repo, key, slug);
      const now = recOf(d, key);
      put(d, key, now.stage, { worktrees: { ...now.worktrees, [repo]: made.path }, branch: now.branch ?? made.branch }, { slug, branches: { ...saved(now).branches, [repo]: made.branch } });
    }
  }
  let out: { labels: string[] };
  try {
    out = await d.stages.note(candidateOf(recOf(d, key)), {
      comment: `the owner asked the worker to try ${key} again (--retry). It carries on from ${RETRY_WORDS[r.stage] ?? `the stage ${r.stage}`}, with a fresh count of attempts.`,
      addLabels: [],
    });
  } catch (e) {
    if (e instanceof StageResultError && /label list lost/.test(e.message) && !d.breaker.tripped) {
      return park(
        d,
        key,
        `${key} was put back to work with --retry, but its labels in Jira are not what the worker expects. Most likely worker-parked or needs-owner is still on the issue: remove it in Jira first, then run --retry ${key} again. What the check found: ${errText(e)}`,
        ['worker-parked'],
      );
    }
    throw e;
  }
  put(d, key, recOf(d, key).stage, {}, { labels: out.labels, retried: undefined });
  log(d, `${key}: carried on after --retry, from stage ${r.stage}`);
  return 'continue';
}

// ---------------------------------------------------------------- the entry point

/**
 * One unit of work: the in-flight issue resumed from its saved stage, else a proof-window pass over the merged issues when it
 * can make progress, else the next pick. 'idle' when nothing could be done now (also while a saved back-off runs), 'stopped'
 * when the stop request was seen between steps, 'tripped' when the circuit breaker has tripped (nothing is counted against
 * an issue then), 'halted' when the worker must stop itself (the reason is in `state.env.halted`).
 */
export async function runCycle(d: WorkerDeps): Promise<CycleResult> {
  if (d.stopRequested()) return 'stopped';
  if (d.breaker.tripped) return 'tripped';
  // After an environment fault nothing is tried before its wait is over, whatever restarts in between.
  if (backoffLeftMs(d.state, d.now()) > 0) return 'idle';
  const inFlight = current(d.state);
  if (inFlight) return workIssue(d, inFlight.key);
  // Proof before a pick, so merged issues are not starved by a long backlog; it only acts when it can move something.
  const proof = await proofPass(d);
  if (proof !== 'nothing') return proof;
  return pickNext(d);
}

/**
 * The next issue: Bugs first, then Tasks, then every other type. Each tier is one search that Jira orders (High before Low,
 * oldest first) and that leaves out the issues the worker already holds; a later tier is searched only when the page of
 * the one before it held nothing the worker can take. A tier whose search fails ends the pick: a later tier never jumps
 * ahead of one that could not be read.
 */
async function pickNext(d: WorkerDeps): Promise<CycleResult> {
  for (const tier of PICK_TIERS) {
    if (tier !== PICK_TIERS[0]) {
      if (d.stopRequested()) return 'stopped';
      if (d.breaker.tripped) return 'tripped';
    }
    const page = await pickPage(d, tier);
    if (!Array.isArray(page)) return page;
    const out = await takeFirst(d, page);
    if (out) return out;
  }
  return 'idle';
}

/** One tier's page, or how the cycle ends when it cannot be read. */
async function pickPage(d: WorkerDeps, tier: PickTier): Promise<Candidate[] | CycleResult> {
  const known = knownKeys(d.state, tier);
  const ended = (e: unknown): CycleResult | null => {
    if (e instanceof StageNotRunError) return 'idle';
    if (d.breaker.tripped) return 'tripped';
    if (e instanceof StageOutageError) return outage(d, e);
    return null;
  };
  try {
    return await d.stages.pick(tier, known);
  } catch (e) {
    const end = ended(e);
    if (end) return end;
    if (!known.length) {
      log(d, `pick failed: ${errText(e)}`);
      return 'idle';
    }
    // The list of known keys is the one part of the search that can stop being valid (Jira refuses a search that names an
    // issue which was deleted or moved): asked once more without it, so one stale key cannot stop every pick for good.
    log(d, `pick: the search for ${TIER_WORDS[tier]} failed with ${known.length} known key${known.length === 1 ? '' : 's'} left out (${errText(e)}); asking again without that list`);
  }
  try {
    return await d.stages.pick(tier, []);
  } catch (e) {
    const end = ended(e);
    if (end) return end;
    log(d, `pick failed: ${errText(e)}`);
    return 'idle';
  }
}

/** Takes the first issue of the page the worker may work on (ranked in code as well); null when the page holds none. */
async function takeFirst(d: WorkerDeps, candidates: Candidate[]): Promise<CycleResult | null> {
  for (const c of rank(candidates)) {
    const known = d.state.issues[c.key];
    // Only a planned issue comes back through a pick: when the owner has said go (or the rules no longer ask for it).
    if (known && known.stage !== 'planned') continue;
    const eligible = isEligible(c, { impStatus: (ref) => d.impStatus(ref), skipped: d.state.skipped, ...(d.me !== undefined ? { me: d.me } : {}) });
    if (known) {
      if (!eligible.ok) continue;
      if (needsGoAhead(c, d.storiesAuto, saved(known).result?.scope)) continue;
      put(d, c.key, 'reviewed', {}, { issue: issueFields(c), labels: [...c.labels] });
      log(d, `${c.key}: the go-ahead is there; building it from the saved plan`);
      return continueAfterStep(d, c.key);
    }
    if (!eligible.ok) {
      if (eligible.reason === 'spec completed') {
        skip(d.state, c.key, 'its [IMP-…] spec is already completed on main, so there is nothing left to build');
        d.save();
      }
      log(d, `${c.key}: passed over (${eligible.reason ?? 'not eligible'})`);
      continue;
    }
    startIssue(d.state, c.key, c.type);
    put(d, c.key, 'picked', {}, { issue: issueFields(c), labels: [...c.labels] });
    log(d, `${c.key}: picked`);
    return continueAfterStep(d, c.key);
  }
  return null;
}

/** The pick was a step: honour a stop or a trip before the issue's first stage runs. */
function continueAfterStep(d: WorkerDeps, key: string): Promise<CycleResult> {
  if (d.stopRequested()) return Promise.resolve('stopped');
  if (d.breaker.tripped) return Promise.resolve('tripped');
  return workIssue(d, key);
}

/** Runs the issue's stages until it rests (planned, pr wait over, merged, parked) or the stop request or the breaker ends it. */
async function workIssue(d: WorkerDeps, key: string): Promise<CycleResult> {
  for (;;) {
    const r = recOf(d, key);
    const pending = saved(r).pendingPark;
    if (pending) return park(d, key, pending.reason, pending.labels);
    let next: Step;
    try {
      if (saved(r).retried) {
        next = await resumeRetried(d, key);
      } else switch (r.stage) {
        case 'picked':
          next = await reviewStep(d, key);
          break;
        case 'reviewed':
          next = await decideStep(d, key);
          break;
        case 'claimed':
          put(d, key, 'implementing');
          next = 'continue';
          break;
        case 'implementing':
          next = await implementStep(d, key);
          break;
        case 'pr-open':
          next = await mergeWaitStep(d, key);
          break;
        default:
          return 'worked';
      }
    } catch (e) {
      return failure(d, key, e, r.stage);
    }
    if (next !== 'continue') return next;
    if (d.stopRequested()) return 'stopped';
    if (d.breaker.tripped) return 'tripped';
  }
}

// ---------------------------------------------------------------- picked -> reviewed -> planned | claimed

async function reviewStep(d: WorkerDeps, key: string): Promise<Step> {
  const r = recOf(d, key);
  const again = saved(r).reviewRound === 2 ? { missing: [...(saved(r).missing ?? [])] } : undefined;
  const out = again ? await d.stages.review(candidateOf(r), again) : await d.stages.review(candidateOf(r));
  const { labels, ...result } = out;
  put(d, key, 'reviewed', { linkedCases: [...result.linkedCases] }, { labels: [...labels], result });
  return 'continue';
}

async function decideStep(d: WorkerDeps, key: string): Promise<Step> {
  const r = recOf(d, key);
  const result = saved(r).result;
  if (!result) {
    put(d, key, 'picked');
    throw new Error('the saved review result is missing, so the issue is reviewed again');
  }
  const c = candidateOf(r);
  if (result.kind === 'no-action') {
    const extra = [result.question ? `Question for the owner: ${result.question}` : '', result.plan ? `What the review found: ${result.plan}` : ''].filter(Boolean);
    return park(
      d,
      key,
      [`the review found no code work for ${key} (it cannot be reproduced, is a duplicate, works as designed, or is not code work), so no change was made and the worker will not close it. The owner decides what happens next.`, ...extra].join('\n\n'),
      ['needs-owner'],
    );
  }
  if (result.question) {
    return park(d, key, `the review of ${key} found a gap only the owner can settle, so no work was started.\n\nQuestion for the owner: ${result.question}`, ['needs-owner']);
  }
  // The checklist, as the code reads the description after the review (the closing check reads it the same way, so an
  // issue that is incomplete here could never be closed): one more review round naming the missing parts, then the owner.
  // Before the plan note and before any worktree, so nothing is built on a description that cannot pass.
  if (result.complete === false) {
    const missing = (result.missing ?? []).filter((l) => typeof l === 'string' && l !== '');
    const named = missing.length ? missing.join(', ') : 'the code could not name them';
    if (saved(r).reviewRound !== 2) {
      put(d, key, 'picked', {}, { reviewRound: 2, missing });
      log(d, `${key}: the description is still incomplete after the review (missing: ${named}); one more review round`);
      return 'continue';
    }
    return park(
      d,
      key,
      `the description of ${key} is still incomplete after two reviews, so no work was started. Missing: ${named}. ` +
        'The worker reads the description by form: each part needs a heading that is exactly that label, or a line that starts with the label and a colon, with text under or after it. ' +
        'Without these parts the closing check can never pass, so the worker builds nothing on it. The owner adds the missing parts (or says they do not apply), then the issue can be taken again.',
      ['needs-owner'],
    );
  }
  if (needsGoAhead(c, d.storiesAuto, result.scope)) {
    const out = await d.stages.note(c, {
      comment: `plan for ${key}. It waits for the owner's go-ahead: add the label worker-go and the worker builds it as planned.\n\n${result.plan ?? '(no written plan)'}`,
      addLabels: ['needs-go-ahead'],
    });
    put(d, key, 'planned', {}, { labels: out.labels });
    log(d, `${key}: planned, waiting for worker-go`);
    return 'worked';
  }
  // Worktrees (reused after a crash: same slug, same branch), then the claim naming the branch.
  const slug = saved(r).slug ?? sanitizeSlug(c.summary);
  for (const repo of result.repos) {
    const made = await d.repos.create(repo, key, slug);
    const now = recOf(d, key);
    put(d, key, now.stage, { worktrees: { ...now.worktrees, [repo]: made.path }, branch: now.branch ?? made.branch }, { slug, branches: { ...saved(now).branches, [repo]: made.branch } });
  }
  const branch = recOf(d, key).branch;
  if (!branch) throw new Error('no worktree was made, so there is no branch to claim the issue on');
  const out = await d.stages.claim(c, branch);
  put(d, key, 'claimed', {}, { labels: out.labels });
  return 'continue';
}

// ---------------------------------------------------------------- implementing -> pr-open

const lines = (out: string): string[] => unique(out.split(/\r?\n/).map((l) => l.trim().replace(/\\/g, '/')).filter((l) => l !== ''));

/**
 * Every file the branch changed, deletions included: a deleted file is still deployed, listed in the PR and the record, and
 * checked against what the change may touch. Only where tests are counted as proof are the deleted ones left out.
 */
function gitChanged(d: WorkerDeps, wt: string): string[] {
  // --no-renames: a rename is listed as its old path (deleted) and its new path (added), so a moved file is never hidden.
  return lines(d.exec('git', ['diff', '--name-only', '--no-renames', 'origin/main...HEAD'], wt));
}

/** Files the branch deleted. */
function gitDeleted(d: WorkerDeps, wt: string): string[] {
  // --no-renames: the old path of a renamed file is a deleted file (without it, --diff-filter=D skips renames).
  return lines(d.exec('git', ['diff', '--name-only', '--no-renames', '--diff-filter=D', 'origin/main...HEAD'], wt));
}

const KEY_CHAR = /[A-Za-z0-9_-]/;

/** True when `key` stands as a whole key in `line` (so KAN-1-CASE-1 is not found in KAN-1-CASE-10). */
function hasKey(line: string, key: string): boolean {
  for (let at = line.indexOf(key); at !== -1; at = line.indexOf(key, at + 1)) {
    if (!KEY_CHAR.test(line.charAt(at - 1)) && !KEY_CHAR.test(line.charAt(at + key.length))) return true;
  }
  return false;
}

/** The lines the branch added to these files (`+` lines of its own diff, not the `+++` file headers). */
function addedLines(d: WorkerDeps, wt: string, files: string[]): string[] {
  const out = d.exec('git', ['diff', 'origin/main...HEAD', '--', ...files], wt);
  return out.split(/\r?\n/).filter((l) => l.startsWith('+') && !l.startsWith('+++'));
}

/** Runs one unit test file in the worktree: passed, failed (the test run said so) or inconclusive (it could not run). */
function runUnit(d: WorkerDeps, wt: string, path: string): TestRecord['status'] {
  try {
    d.exec('node', ['--import', 'tsx', '--test', path], wt);
    return 'passed';
  } catch (e) {
    return typeof (e as { status?: unknown } | null)?.status === 'number' ? 'failed' : 'inconclusive';
  }
}

/** How a comment or a log line names each repository. */
const REPO_WORDS: Record<RepoName, string> = { 'sand-bench': 'Sand Bench', engine: 'the test engine' };
/** One error as tsc prints it with `--pretty false`: `path(line,col): error TSnnnn: message`. Capture 1 is the path. */
const TSC_ERROR = /^(.+?)\((\d+),(\d+)\): error TS\d+: /;
/** How many type errors a failed check names, and how long each named line may be. */
const TYPE_ERRORS_NAMED = 20;
const TYPE_ERROR_LINE_MAX = 300;

/** A path as git or tsc prints it, made comparable: forward slashes, no leading `./`, lower case (Windows names files either way). */
const comparablePath = (p: string): string => p.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').toLowerCase();

const printedBy = (x: unknown): string => (typeof x === 'string' ? x : x instanceof Uint8Array ? Buffer.from(x).toString('utf8') : '');

/**
 * The type check of one worktree, before any pull request: null when the change may go on, otherwise the problem for the
 * checks before the PR (its lines already masked, so they can be kept for the next implement round as they are).
 *
 * A type error counts only when it is in a file the change touches (`touched`: the changed and added files git showed
 * for the branch, without the deleted ones). Errors anywhere else were there before the change: one log line with
 * their count, and they fail nothing. A command that could not be run, was stopped at its time limit, or ended with an
 * error and not one line this code can read, is a failed check: a type check never passes without having been read.
 */
function typeCheckProblem(d: WorkerDeps, key: string, repo: RepoName, wt: string, touched: string[]): string | null {
  const where = REPO_WORDS[repo];
  const check = (d.typeCheck ?? TYPE_CHECK)[repo];
  if (!check) {
    log(d, `${key}: no type check is configured in ${where}`);
    return null;
  }
  // Masked first, cut second: a cut through the middle of a secret would leave a piece the mask no longer finds.
  const short = (text: string): string => {
    const clean = masked(d, text);
    return clean.length > TYPE_ERROR_LINE_MAX ? `${clean.slice(0, TYPE_ERROR_LINE_MAX - 1)}…` : clean;
  };
  try {
    d.exec(check.cmd, [...check.args], wt);
    return null;
  } catch (e) {
    const err = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; code?: unknown; stdout?: unknown; stderr?: unknown };
    const printed = `${printedBy(err.stdout)}\n${printedBy(err.stderr)}`;
    const errors = printed.split(/\r?\n/).map((l) => l.trim()).filter((l) => TSC_ERROR.test(l));
    if (typeof err.status !== 'number' || !errors.length) {
      const said = err.code === 'ETIMEDOUT' ? 'it did not end within its time limit' : printed.replace(/\s+/g, ' ').trim() || errText(e);
      return `the type check of ${where} could not be run (${check.cmd} ${check.args.join(' ')}): ${short(said)}`;
    }
    const mine = new Set(touched.map(comparablePath));
    const own = errors.filter((l) => mine.has(comparablePath(TSC_ERROR.exec(l)?.[1] ?? '')));
    const others = errors.length - own.length;
    if (others) {
      log(d, `${key}: the type check of ${where} shows ${others} error${others === 1 ? '' : 's'} in files the change does not touch; they are the base's own and do not fail the check`);
    }
    if (!own.length) return null;
    const count = `${own.length} error${own.length === 1 ? '' : 's'}${own.length > TYPE_ERRORS_NAMED ? `; the first ${TYPE_ERRORS_NAMED} are named` : ''}`;
    return `the type check of ${where} failed in files the change touches (${count}):\n${own.slice(0, TYPE_ERRORS_NAMED).map(short).join('\n')}`;
  }
}

/** A test as reported by a run, without anything it claimed about the result. */
const asClaim = (t: TestRecord): TestRecord => ({ name: t.name, kind: t.kind, path: t.path, ...(t.how ? { how: t.how } : {}) });

/**
 * True when the issue's pull request in that repository is merged already. A later round (one made after a check failed
 * on the other pull request) leaves that repository as it is: its change is on main, so nothing is implemented, reviewed,
 * checked or pushed there, and what was recorded for it stays.
 */
const prMerged = (r: IssueRecord, repo: RepoName): boolean => r.prs.some((p) => p.repo === repo && p.merged === true);

/** Whether a test belongs to that repository: the cases are the test engine's, unit and SIT tests Sand Bench's. */
const testOf = (repo: RepoName) => (t: TestRecord): boolean => (repo === 'engine') === (t.kind === 'catalogue');

/** The deleted files that are tests: the worker never deletes one, so they fail the checks before the pull request. */
const deletedTestsOf = (sbGone: string[], enGone: string[]): string[] => [
  ...sbGone.filter((f) => SAND_BENCH_TEST.test(f)),
  ...enGone.filter((f) => CATALOGUE_FILE.test(f) || f.startsWith('tests/')),
];

/** What the record holds for one repository right now (copies, so a later round cannot change a note of it). */
function repoFacts(r: IssueRecord, repo: RepoName): RepoFacts {
  const s = saved(r);
  const tests = r.tests.filter(testOf(repo)).map((t) => ({ ...t }));
  if (repo === 'sand-bench') return { files: [...(r.changedFiles ?? [])], deleted: [...(s.deleted?.sandBench ?? [])], tests };
  return {
    files: [...(s.engineFiles ?? [])],
    deleted: [...(s.deleted?.engine ?? [])],
    tests,
    catalogueFiles: [...(r.catalogueFiles ?? [])],
    newCaseKeys: [...(r.newCaseKeys ?? [])],
    droppedKeys: [...(s.droppedKeys ?? [])],
  };
}

/** The bookkeeping of a branch that was just published: what the record holds for its repository is what GitHub has. */
function publishedNow(r: IssueRecord, repo: RepoName): Partial<Saved> {
  const s = saved(r);
  return { pushed: { ...s.pushed, [repo]: repoFacts(r, repo) }, roundNotPushed: { ...s.roundNotPushed, [repo]: false } };
}

/**
 * A round is about to run in a worktree whose pull request exists: from here until its push the worktree may hold
 * commits GitHub never got. What was pushed is noted first when no note of it exists: only in a state saved before
 * this rule, where the record at the start of a later round is what the last push left (unless that state was saved
 * in the middle of a round, which this code cannot tell).
 */
function roundStarts(d: WorkerDeps, key: string, repo: RepoName): void {
  const r = recOf(d, key);
  if (!r.prs.some((p) => p.repo === repo && !p.merged)) return;
  const s = saved(r);
  put(d, key, r.stage, {}, { pushed: { ...s.pushed, [repo]: s.pushed?.[repo] ?? repoFacts(r, repo) }, roundNotPushed: { ...s.roundNotPushed, [repo]: true } });
}

/** The log line for a round that was dropped because its pull request was merged meanwhile (after the key and the URL). */
const ROUND_DROPPED = 'was merged while a round of the worker ran: the commits of that round were not pushed and are not on main, so the record keeps what was pushed before';

/**
 * The pull request of that repository turned out to be merged. When a round ran in its worktree since the branch was
 * last published, the commits of that round were never pushed and are not on main: the record goes back to what was
 * pushed (files, deletions, tests, cases), so the closing check and the closing record never name them. No attempt is
 * counted and nothing is parked: the pull request is on main, and the issue is fine. Nothing in the worktree is
 * touched either: the commits stay on the local branch (see `unpushedRoundWhy` for what that means at the proof).
 * True when a round was dropped that way.
 */
function keepWhatWasPushed(d: WorkerDeps, key: string, repo: RepoName): boolean {
  const r = recOf(d, key);
  const s = saved(r);
  const was = s.pushed?.[repo];
  if (!s.roundNotPushed?.[repo] || !was) return false;
  const deleted = {
    sandBench: repo === 'sand-bench' ? [...was.deleted] : (s.deleted?.sandBench ?? []),
    engine: repo === 'engine' ? [...was.deleted] : (s.deleted?.engine ?? []),
  };
  const mine = was.tests.map((t) => ({ ...t }));
  const others = r.tests.filter((t) => !testOf(repo)(t));
  // In the order implementOnce writes them: Sand Bench's tests, then the cases.
  const tests = repo === 'sand-bench' ? [...mine, ...others] : [...others, ...mine];
  const bag: Partial<Saved> = { deleted, deletedTests: deletedTestsOf(deleted.sandBench, deleted.engine) };
  if (repo === 'sand-bench') {
    put(d, key, r.stage, { changedFiles: [...was.files], tests }, bag);
  } else {
    put(
      d,
      key,
      r.stage,
      { catalogueFiles: [...(was.catalogueFiles ?? [])], newCaseKeys: [...(was.newCaseKeys ?? [])], tests },
      { ...bag, engineFiles: [...was.files], droppedKeys: [...(was.droppedKeys ?? [])] },
    );
  }
  return true;
}

/**
 * The first thing the implement step does: a pull request of the issue that was merged since the worker last read it
 * (a person can merge one whose check failed) is recorded as merged, so no further round is made in its repository: a
 * round there could never be pushed. When a round already ran there and was not pushed (it failed its own checks, or
 * the worker was stopped), the record goes back to what was pushed (`keepWhatWasPushed`). A state that cannot be read
 * decides nothing: the round goes on, and the push asks again.
 */
async function seeMergedPrs(d: WorkerDeps, key: string): Promise<void> {
  for (const pr of recOf(d, key).prs) {
    if (pr.merged) continue;
    let st: PrStatus;
    try {
      st = await d.repos.prState(pr.url);
    } catch (e) {
      log(d, `${key}: could not read the state of ${pr.url} before the round: ${errText(e)}`);
      continue;
    }
    if (st.state !== 'merged') continue;
    const dropped = keepWhatWasPushed(d, key, pr.repo);
    const now = recOf(d, key);
    const seen: PrRecord = { ...pr, merged: true, ...(st.mergeCommit ? { mergeCommit: st.mergeCommit } : {}) };
    put(d, key, now.stage, { prs: now.prs.map((p) => (p.url === pr.url ? seen : p)) });
    log(d, dropped ? `${key}: ${pr.url} ${ROUND_DROPPED}` : `${key}: ${pr.url} is merged already, so no further round is made in ${REPO_WORDS[pr.repo]}`);
  }
}

async function implementStep(d: WorkerDeps, key: string): Promise<Step> {
  await seeMergedPrs(d, key);
  {
    // Every pull request of the issue is merged already: nothing is left to implement or to push, and the merge wait
    // reads them as merged (a person merged one whose check had failed, or the issue was parked meanwhile and put back).
    const r = recOf(d, key);
    const repos = saved(r).result?.repos ?? [];
    if (repos.length && repos.every((repo) => prMerged(r, repo))) {
      put(d, key, 'pr-open');
      return 'continue';
    }
  }
  if (!saved(recOf(d, key)).approved) {
    for (let round = 1; ; round++) {
      if (!saved(recOf(d, key)).implemented) await implementOnce(d, key);
      const r = recOf(d, key);
      const sbTree = r.worktrees['sand-bench'];
      const enTree = r.worktrees.engine;
      const wt = { ...(sbTree && !prMerged(r, 'sand-bench') ? { sandBench: sbTree } : {}), ...(enTree && !prMerged(r, 'engine') ? { engine: enTree } : {}) };
      const verdict = await d.stages.reviewDiff(candidateOf(r), wt, saved(r).result);
      if (verdict.approve) break;
      put(d, key, 'implementing', {}, { implemented: false, notes: verdict.notes });
      if (round >= MAX_DIFF_ROUNDS) return failAttempt(d, key, `the diff review did not approve the change after ${MAX_DIFF_ROUNDS} rounds:\n${verdict.notes}`);
    }
    const problems = await localGates(d, key);
    if (problems.length) {
      return failAttempt(d, key, `the checks before the pull request failed:\n- ${problems.join('\n- ')}`, 'implementing', { implemented: false, notes: problems.join('\n') });
    }
    put(d, key, 'implementing', {}, { approved: true, notes: undefined });
    if (d.stopRequested()) return 'stopped';
  }
  // One PR per repository; one that is already recorded is never opened again (openPr itself reuses an open or merged
  // one): the commits of a later round are pushed to its branch.
  const r0 = recOf(d, key);
  const result = saved(r0).result;
  // The engine branch is looked at once more before anything is pushed, in every round: the checks above ran code the
  // implement run wrote (a unit test, the catalogue files), and that code could have committed more files since the
  // round was checked.
  const engineWt = r0.worktrees.engine;
  if (engineWt && result?.repos.includes('engine') && !prMerged(r0, 'engine')) {
    const refused = engineRefused(gitChanged(d, engineWt), gitDeleted(d, engineWt));
    if (refused.length) {
      const why = engineRefusedWhy(key, refused);
      return failAttempt(d, key, why, 'implementing', { implemented: false, approved: false, notes: `${why}. ${ENGINE_UNDO}` });
    }
  }
  let pushed = false;
  for (const repo of result?.repos ?? []) {
    const r = recOf(d, key);
    const have = r.prs.find((p) => p.repo === repo);
    if (have?.merged) continue;
    const wt = r.worktrees[repo];
    const branch = saved(r).branches?.[repo];
    if (!wt || !branch) throw new Error(`the ${repo} worktree or its branch is not recorded`);
    if (have) {
      if (await pushToPr(d, key, have, wt, branch)) pushed = true;
      continue;
    }
    const files = repo === 'sand-bench' ? (r.changedFiles ?? []) : (saved(r).engineFiles ?? []);
    const tests = r.tests.filter(testOf(repo));
    const text = buildPrText(candidateOf(r), repo, { ...(result?.plan ? { summary: result.plan } : {}), tests, changedFiles: files });
    const pr = await d.repos.openPr(wt, { ...text, branch, repo });
    put(d, key, 'implementing', { prs: [...recOf(d, key).prs.filter((p) => p.repo !== repo), { ...pr, repo }] }, publishedNow(recOf(d, key), repo));
  }
  // The wait for the merge agents counts from when the pull requests were opened, and starts again when a later round
  // was pushed to one of them: its checks run anew.
  const now = d.now().toISOString();
  put(d, key, 'pr-open', {}, { prWaitFrom: pushed ? now : (saved(recOf(d, key)).prWaitFrom ?? now) });
  return 'continue';
}

/**
 * The commits of a later round go to the pull request that already exists: one plain push of its branch (repos.ts,
 * never forced), and only while the pull request is open. A closed one is the merge wait's to park; when its state
 * cannot be read the push is made all the same. One that was merged while the round ran gets nothing: the commits of
 * the round stay local, and the record goes back to what was pushed (`keepWhatWasPushed`). True when it pushed.
 */
async function pushToPr(d: WorkerDeps, key: string, pr: PrRecord, wt: string, branch: string): Promise<boolean> {
  let state: PrStatus['state'] | undefined;
  try {
    state = (await d.repos.prState(pr.url)).state;
  } catch (e) {
    log(d, `${key}: could not read the state of ${pr.url} before the push: ${errText(e)}`);
  }
  if (state === 'merged') {
    const dropped = keepWhatWasPushed(d, key, pr.repo);
    log(d, dropped ? `${key}: ${pr.url} ${ROUND_DROPPED}` : `${key}: ${pr.url} is merged, so nothing is pushed to it`);
    return false;
  }
  if (state === 'closed') {
    log(d, `${key}: ${pr.url} is closed, so nothing is pushed to it`);
    return false;
  }
  await d.repos.pushBranch(wt, branch);
  put(d, key, recOf(d, key).stage, {}, publishedNow(recOf(d, key), pr.repo));
  log(d, `${key}: pushed the branch ${branch} to its pull request ${pr.url}, which already exists`);
  return true;
}

/**
 * Before a round adds commits to a branch whose pull request is open, the branch is brought up to what GitHub has: the
 * merge agent may have merged main into it there, the failed check ran on that commit, and a push from a branch without
 * it would be rejected. Fast-forward only; a branch that cannot be brought up fails the round before anything is written.
 *
 * main is fetched right after the pull. The pull fetches the one branch only, so `origin/main` stays where the last
 * fetch of main in that repository left it (the worktrees of a repository share that ref); a branch the merge agent
 * merged main into then holds commits of a newer main, and every git read of the round (`gitChanged`, `gitDeleted`,
 * `addedLines`, the diff review's own diff) compares with `origin/main` and would list what main changed in between
 * as the issue's change: refused in the test engine, with a note telling the next round to undo files that are
 * main's. A main that cannot be fetched fails the round here, before the implement run: no round is made on file
 * lists that may be wrong.
 */
async function pullOpenPr(d: WorkerDeps, r: IssueRecord, repo: RepoName, wt: string): Promise<void> {
  const branch = saved(r).branches?.[repo];
  if (!branch || !r.prs.some((p) => p.repo === repo && !p.merged)) return;
  await d.repos.pullBranch(wt, branch);
  try {
    d.exec('git', ['fetch', 'origin', 'main'], wt);
  } catch (e) {
    // The text only, never the error itself: what a command printed is masked where the failed attempt is written.
    throw new Error(`main could not be fetched in the ${REPO_WORDS[repo]} worktree after its branch was pulled, so the round was not started: ${errText(e)}`);
  }
}

/** The changed engine files the worker's pull request may not touch, each as the comment names it. */
function engineRefused(changed: string[], gone: string[]): Array<{ file: string; line: string; why: string }> {
  return changed.flatMap((file) => {
    const why = engineFileRefusal(file);
    return why === null ? [] : [{ file, line: `test engine: ${file}${gone.includes(file) ? ' (deleted)' : ''}`, why }];
  });
}

const engineRefusedWhy = (key: string, refused: Array<{ line: string; why: string }>): string =>
  `the test engine pull request for ${key} may change only test cases, tests and documentation, but the change touches: ${refused.map((x) => `${x.line} (${x.why})`).join(', ')}`;

const ENGINE_UNDO = `Undo the changes to those files: a change the product needs belongs in the Sand Bench repository, and nothing else in the test engine is the worker's to change. ${ENGINE_FILES_RULE}`;

/** A later round's plan keeps at least this much of the review's plan when it gives way to what the round must change. */
const PLAN_KEPT_MIN = 2000;
const ROUND_NOTES_HEAD = '\n\nWhat this round must change (from the diff review or the checks of the previous round):\n';

/**
 * The plan a later round is given: the review's plan, then what this round must change. The implement prompt shows
 * `PLAN_SHOWN_MAX` characters of the two together and cuts the end, and the end is where the notes stand (the end of a
 * failed check's log, the last type errors). So when the two are too long together the plan gives way, down to
 * `PLAN_KEPT_MIN` characters: what the plan asked for is on the branch already, what the round must change is only in
 * the notes. The saved plan, which the closing record writes, is never shortened.
 */
function planForRound(plan: string, notes: string): string {
  const room = Math.max(PLAN_KEPT_MIN, PLAN_SHOWN_MAX - charCount(ROUND_NOTES_HEAD) - charCount(notes));
  const kept = charCount(plan) > room ? `${firstChars(plan, room - 1).trimEnd()}…` : plan;
  return `${kept}${ROUND_NOTES_HEAD}${notes}`;
}

/** One implement round in each worktree; the file list and the tests are then taken from git, not from the run. */
async function implementOnce(d: WorkerDeps, key: string): Promise<void> {
  const r = recOf(d, key);
  const s = saved(r);
  const result = s.result;
  if (!result) throw new Error('the saved review result is missing');
  const plan: ReviewResult = s.notes ? { ...result, plan: planForRound(result.plan ?? '', s.notes) } : result;
  const c = candidateOf(r);
  const claims: TestRecord[] = [];
  let caseKeys: string[] = [];
  const sb = r.worktrees['sand-bench'];
  const en = r.worktrees.engine;
  // A repository whose pull request is merged already is left as it is (see `prMerged`): no run there, and the files,
  // case keys and tests recorded for it in the earlier round are kept.
  const keptSb = result.repos.includes('sand-bench') && prMerged(r, 'sand-bench');
  const keptEn = result.repos.includes('engine') && prMerged(r, 'engine');
  const inSb = result.repos.includes('sand-bench') && !keptSb;
  const inEn = result.repos.includes('engine') && !keptEn;
  if (inSb) {
    if (!sb) throw new Error('the Sand Bench worktree is not recorded');
    await pullOpenPr(d, r, 'sand-bench', sb);
    roundStarts(d, key, 'sand-bench');
    claims.push(...(await d.stages.implementProduction(c, { sandBench: sb }, plan)).tests);
  }
  if (inEn) {
    if (!en) throw new Error('the engine worktree is not recorded');
    await pullOpenPr(d, r, 'engine', en);
    roundStarts(d, key, 'engine');
    const out = await d.stages.implementCatalogue(c, { engine: en }, plan);
    caseKeys = unique(out.caseKeys);
    claims.push(...out.tests);
  }
  // Every changed file, deletions included (a commit that only deletes files is still a commit).
  const sbFiles = sb && inSb ? gitChanged(d, sb) : keptSb ? (r.changedFiles ?? []) : [];
  const enFiles = en && inEn ? gitChanged(d, en) : keptEn ? (s.engineFiles ?? []) : [];
  if (inSb && !sbFiles.length) throw new Error('the implement run left no commit in the Sand Bench worktree');
  if (inEn && !enFiles.length) throw new Error('the implement run left no commit in the engine worktree');
  const sbGone = sb && inSb ? gitDeleted(d, sb) : keptSb ? (s.deleted?.sandBench ?? []) : [];
  const enGone = en && inEn ? gitDeleted(d, en) : keptEn ? (s.deleted?.engine ?? []) : [];
  // In the test engine only case files, tests and documentation may change, whatever the kind of work (R74).
  const enRefused = engineRefused(enFiles, enGone);
  if (result.kind === 'test-only') {
    // An already-fixed Bug changes, adds and deletes nothing outside the test paths, in either repository.
    const production = [...sbFiles.filter((f) => !TEST_ONLY_ALLOWED.test(f)).map((f) => (sbGone.includes(f) ? `${f} (deleted)` : f)), ...enRefused.map((x) => x.line)];
    if (production.length) {
      const why = `the review found ${key} already fixed on main, so only regression tests may change, but these files are production code: ${production.join(', ')}`;
      // The next round is told to take the production change out again.
      put(d, key, 'implementing', {}, { implemented: false, notes: `${why}. Undo the changes to those files and keep only the regression tests.${enRefused.length ? ` ${ENGINE_FILES_RULE}` : ''}` });
      throw new Error(why);
    }
  }
  if (enRefused.length) {
    const why = engineRefusedWhy(key, enRefused);
    // The round fails before the diff review and long before any pull request; the next one is told to take the files out.
    put(d, key, 'implementing', {}, { implemented: false, notes: `${why}. ${ENGINE_UNDO}` });
    throw new Error(why);
  }
  // The worker never deletes a test: a deleted test or catalogue file fails the checks before the PR.
  const deletedTests = deletedTestsOf(sbGone, enGone);
  // Where tests are counted as proof, a deleted file never counts.
  const sbKept = sbFiles.filter((f) => !sbGone.includes(f));
  const catalogueFiles = keptEn ? (r.catalogueFiles ?? []) : enFiles.filter((f) => !enGone.includes(f) && CATALOGUE_FILE.test(f));
  // A case key counts only when it stands in a line the worker's own diff added to a catalogue file.
  const added = en && inEn && catalogueFiles.length && caseKeys.length ? addedLines(d, en, catalogueFiles) : [];
  const verified = keptEn ? (r.newCaseKeys ?? []) : caseKeys.filter((k) => added.some((l) => hasKey(l, k)));
  const droppedKeys = keptEn ? (s.droppedKeys ?? []) : caseKeys.filter((k) => !verified.includes(k));
  if (inEn && droppedKeys.length) log(d, `${key}: case keys the run reported but its diff does not add were dropped: ${droppedKeys.join(', ')}`);
  // Only tests whose file git shows as changed count; any status the run reported is dropped. The tests of a merged
  // repository stay as they were recorded, with the result the worker's own run of them gave.
  const tests: TestRecord[] = keptSb
    ? r.tests.filter((t) => t.kind === 'unit' || t.kind === 'sit')
    : claims.filter((t) => (t.kind === 'unit' || t.kind === 'sit') && sbKept.includes(t.path)).map(asClaim);
  if (keptEn) tests.push(...r.tests.filter((t) => t.kind === 'catalogue'));
  for (const caseKey of keptEn ? [] : verified) {
    const claimed = claims.find((t) => t.kind === 'catalogue' && t.name.includes(caseKey) && catalogueFiles.includes(t.path));
    // Nothing has run yet, and which application the case belongs to is asked at the proof: the proof writes where it ran.
    tests.push({ name: caseKey, kind: 'catalogue', path: claimed?.path ?? catalogueFiles[0] ?? 'apps/api/src/catalog', how: HOW_BEFORE_PROOF });
  }
  put(
    d,
    key,
    'implementing',
    { changedFiles: sbFiles, catalogueFiles, newCaseKeys: verified, tests },
    { engineFiles: enFiles, implemented: true, approved: false, droppedKeys, deletedTests, deleted: { sandBench: sbGone, engine: enGone } },
  );
}

/**
 * The checks before any PR: unit tests run here, SIT recorded deferred, the catalogue checks in the engine worktree, and
 * the type check of each worktree (the first live run opened a pull request whose new test did not compile).
 */
async function localGates(d: WorkerDeps, key: string): Promise<string[]> {
  const r = recOf(d, key);
  const problems: string[] = [];
  const sb = r.worktrees['sand-bench'];
  // A repository whose pull request is merged already is not checked again (see `prMerged`): its tests keep their results.
  const sbMerged = prMerged(r, 'sand-bench');
  const tests = r.tests.map((t): TestRecord => {
    if (t.kind !== 'catalogue' && sbMerged) return t;
    if (t.kind === 'sit') return { ...t, status: 'deferred' };
    if (t.kind !== 'unit') return t;
    const status = sb ? runUnit(d, sb, t.path) : 'inconclusive';
    if (status !== 'passed') problems.push(`the unit test "${t.name}" (${t.path}) ${status === 'failed' ? 'failed' : 'could not be run'}`);
    return { ...t, status };
  });
  if (r.worktrees.engine && saved(r).result?.repos.includes('engine') && !prMerged(r, 'engine')) {
    try {
      d.deploy.checkCatalogue(r.worktrees.engine);
    } catch (e) {
      problems.push(errText(e));
    }
  }
  const s = saved(r);
  for (const repo of s.result?.repos ?? []) {
    if (prMerged(r, repo)) continue;
    const wt = r.worktrees[repo];
    if (!wt) {
      problems.push(`the type check of ${REPO_WORDS[repo]} could not be run: its worktree is not recorded`);
      continue;
    }
    // The files git showed for the branch in this round, without the ones the change deletes.
    const changed = repo === 'sand-bench' ? (r.changedFiles ?? []) : (s.engineFiles ?? []);
    const gone = (repo === 'sand-bench' ? s.deleted?.sandBench : s.deleted?.engine) ?? [];
    const problem = typeCheckProblem(d, key, repo, wt, changed.filter((f) => !gone.includes(f)));
    if (problem) problems.push(problem);
  }
  if (s.deletedTests?.length) problems.push(`the change deletes test files, which the worker never does: ${s.deletedTests.join(', ')}`);
  if (!tests.some((t) => t.kind === 'unit' || t.kind === 'catalogue')) {
    problems.push('no unit test or catalogue case was added or fixed (only files git shows as changed count)');
  }
  if (problems.length && s.droppedKeys?.length) {
    problems.push(`the case keys ${s.droppedKeys.join(', ')} were reported, but no line the change adds to a catalogue file holds them, so they do not count`);
  }
  put(d, key, 'implementing', { tests });
  return problems;
}

// ---------------------------------------------------------------- pr-open -> merged

/** An open pull request of the issue with a failed check: the commit its branch stands at, and the checks. */
interface FailedPr {
  pr: PrRecord;
  sha: string;
  checks: FailedCheck[];
}

/** A log as it is printed to a terminal, without the colour codes and byte-order marks GitHub's logs carry. */
const plainLog = (text: string): string => text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/\uFEFF/g, '');

/**
 * The start of a line as `gh run view <id> --log-failed` printed it in the one real log read (2026-12-24): the job,
 * the step and a timestamp, with tabs between the three. That was 48 characters of every line, and they said nothing.
 */
const LOG_LINE_COLUMNS = /^[^\t]*\t[^\t]*\t\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/;
/**
 * The marker of an error line in that log, and the line with which its failed step ended. Both count only where a
 * line starts with them once the columns are gone, which is where all fifteen stood in that log. The same words
 * further along in a line are something the job printed (a test that shows what it expected), and end nothing.
 */
const LOG_ERROR = '##[error]';
const LOG_STEP_FAILED = '##[error]Process completed with exit code';

/** Where the text of a failed job's log ends: `step`, `error` or `none` (see `failedStepText`). */
type LogCut = 'step' | 'error' | 'none';

/**
 * What a fix round should read of a failed job's log: the end of the step that failed, not the end of the log. After
 * the step that failed a job goes on writing (its clean-up, the log of a database it had started), and on the first
 * real log that was 78 lines: the end of the log said nothing about the failure, which stood above it.
 *
 * In this order, which is the rule for anything a command printed:
 * 1. Colour codes and byte-order marks go, and the whole log is cleared of secrets (`mask`), before any of it is
 *    dropped or cut: a cut through a secret would leave a piece the mask no longer finds.
 * 2. The columns at the start of each line go (`LOG_LINE_COLUMNS`; a line without all three stays as it is).
 * 3. Where it ends. The first line that starts with `##[error]Process completed with exit code` ends the first step
 *    that failed, and is kept (`step`). When there is no such line, the last line that starts with `##[error]` is
 *    the end (`error`). When no line starts with it, the whole log stays (`none`: the end of the log as before, now
 *    without the columns). Everything after that line is dropped.
 * 4. The marker at the start of a line goes; the text after it stays, and so do the same words inside a line.
 * 5. What is left is cleared of secrets once more: a secret of several lines stands in the log with the columns
 *    between its lines, and is found only now.
 * 6. The last `budget` characters of that are the text.
 */
export function failedStepText(log: string, budget: number, mask: (text: string) => string = (t) => t): { text: string; cut: LogCut } {
  const lines = mask(plainLog(log)).split(/\r?\n/).map((l) => l.replace(LOG_LINE_COLUMNS, ''));
  let end = lines.findIndex((l) => l.startsWith(LOG_STEP_FAILED));
  let cut: LogCut = 'step';
  if (end === -1) {
    end = lines.length - 1;
    while (end >= 0 && !lines[end]?.startsWith(LOG_ERROR)) end--;
    cut = end === -1 ? 'none' : 'error';
  }
  const kept = cut === 'none' ? lines : lines.slice(0, end + 1);
  const text = mask(kept.map((l) => (l.startsWith(LOG_ERROR) ? l.slice(LOG_ERROR.length) : l)).join('\n')).trim();
  return { text: budget > 0 ? text.slice(-budget) : '', cut };
}

/**
 * What stands above the text of a failed job's log in the notes of a round: it says where that text ends. None is
 * longer than the one line used before (`none`), so the room the notes of a failed check need is what it was.
 */
const LOG_CUT_HEAD: Record<LogCut, string> = {
  step: 'The log up to the first failed step:',
  error: 'The log up to its last error line:',
  none: 'The end of what the failed job wrote:',
};

/**
 * A check failed on one of the issue's own open pull requests, at a commit not handled yet. The first live run waited
 * 45 minutes on such a pull request and parked; now it is the issue's work.
 *
 * main is looked at first. When the newest completed run of the failed check's workflow on main failed too, that check
 * is main's trouble and not this change's; a pull request whose every failed check is of that kind is not at fault,
 * and the step throws an `EnvironmentFault` ("the checks of main are red too"): no attempt, nothing recorded, the
 * usual wait, and the same look again after it. Otherwise the issue goes back to `implementing` as one failed attempt
 * (the third parks it): the next implement round is told the failed checks and the end of the step that failed in the
 * job's log (`failedStepText`), and the commit is recorded so the same failure is never counted twice. The pull request itself is left as it is: never
 * closed, never labelled (the labels of the merge agents are a person's).
 *
 * Returns null when main could not be read: nothing is decided, and the next look asks again.
 */
async function ownChecksFailed(d: WorkerDeps, key: string, fresh: FailedPr[]): Promise<Step | null> {
  const own: FailedPr[] = [];
  const mainsOwn: string[] = [];
  for (const f of fresh) {
    const red = new Map<string, boolean>();
    try {
      for (const c of f.checks) {
        const workflow = c.workflow ?? '';
        if (!red.has(workflow)) red.set(workflow, (await d.repos.baseChecksRed(f.pr.url, c.workflow)) === true);
      }
    } catch (e) {
      log(d, `${key}: the checks of main could not be read for ${f.pr.url} (${errText(e)}), so nothing is decided about its failed check yet`);
      return null;
    }
    const mine = f.checks.filter((c) => red.get(c.workflow ?? '') !== true);
    if (mine.length) own.push({ ...f, checks: mine });
    else mainsOwn.push(f.pr.url);
  }
  if (!own.length) throw new EnvironmentFault(`the checks of main are red too, so ${mainsOwn.join(' and ')} cannot merge; fix main first`);
  const handled = { ...(saved(recOf(d, key)).handledFailSha ?? {}) };
  const named: string[] = [];
  const notes: string[] = [];
  const share = Math.floor(FAILED_LOG_CHARS / own.length);
  for (const f of own) {
    const shown = f.checks.slice(0, FAILED_CHECKS_NAMED).map((c) => `${c.name} (${c.conclusion})`).join(', ');
    const names = f.checks.length > FAILED_CHECKS_NAMED ? `${shown} and ${f.checks.length - FAILED_CHECKS_NAMED} more` : shown;
    named.push(`${f.pr.url}: ${names}`);
    // One read: the run behind the first failed check that has one. A log that cannot be read holds nothing up.
    const withRun = f.checks.find((c) => c.runId !== undefined);
    let tail: { text: string; cut: LogCut } = { text: '', cut: 'none' };
    if (withRun?.runId !== undefined) {
      try {
        // The whole log is cleared of secrets first; then the step that failed is taken from it, and that is cut last.
        tail = failedStepText(await d.repos.failedCheckLog(f.pr.url, withRun.runId), share, (text) => masked(d, text));
      } catch (e) {
        log(d, `${key}: the log of the failed check ${withRun.name} could not be read: ${errText(e)}`);
      }
    }
    const wrote = tail.text ? `${LOG_CUT_HEAD[tail.cut]}\n${tail.text}` : 'What the failed job wrote is not known: the log could not be read.';
    notes.push(`The checks of the pull request ${f.pr.url} failed at commit ${f.sha || '(not known)'}: ${names}.\n${wrote}`);
    handled[f.pr.url] = f.sha;
  }
  return failAttempt(
    d,
    key,
    `a check failed on the worker's own pull request, so the change goes back to the implement step to be put right: ${named.join('; ')}`,
    'implementing',
    { implemented: false, approved: false, notes: masked(d, notes.join('\n\n')), handledFailSha: handled },
  );
}

async function mergeWaitStep(d: WorkerDeps, key: string): Promise<Step> {
  const from = Date.parse(saved(recOf(d, key)).prWaitFrom ?? '') || d.now().getTime();
  const deadline = from + d.mergeWaitMin * 60_000;
  const pollMs = d.mergePollMs ?? DEFAULT_MERGE_POLL_MS;
  for (;;) {
    const r = recOf(d, key);
    const prs: PrRecord[] = [];
    const closed: PrRecord[] = [];
    const failing: FailedPr[] = [];
    for (const pr of r.prs) {
      if (pr.merged && pr.mergeCommit) {
        prs.push(pr);
        continue;
      }
      let st: PrStatus | undefined;
      try {
        st = await d.repos.prState(pr.url);
      } catch (e) {
        log(d, `${key}: could not read the state of ${pr.url}: ${errText(e)}`);
      }
      if (st?.state === 'closed') closed.push(pr);
      else if (st?.state === 'merged') prs.push({ ...pr, merged: true, ...(st.mergeCommit ? { mergeCommit: st.mergeCommit } : {}) });
      else {
        prs.push(pr);
        // Open pull requests only: one that was merged in spite of a failed check counts as merged.
        if (st?.state === 'open' && st.failedChecks?.length) failing.push({ pr, sha: st.headSha ?? '', checks: st.failedChecks });
      }
    }
    // An abandoned PR is kept out of prs: the gate fails on any unmerged PR it is given.
    put(d, key, 'pr-open', { prs });
    if (closed.length) {
      return park(d, key, `the pull request ${closed.map((p) => p.url).join(', ')} was closed without being merged; the worker merges nothing and does not reopen it.`, ['worker-parked']);
    }
    // Only after a `--retry` of an issue whose pull request was closed: with no pull request there is nothing to wait for.
    const lacking = (saved(r).result?.repos ?? []).filter((repo) => !prs.some((p) => p.repo === repo));
    if (lacking.length) {
      return park(d, key, `no pull request is recorded any more for ${lacking.join(' and ')} (it was closed without being merged), so there is nothing to wait for. Use --forget ${key} to start the issue over.`, ['worker-parked']);
    }
    // Merged counts only with its merge commit; one GitHub has not reported yet is asked again on the next look.
    if (prs.every((p) => p.merged && p.mergeCommit)) {
      put(d, key, 'merged');
      log(d, `${key}: merged, waiting for the proof window`);
      return 'worked';
    }
    // A failed check at a commit not handled yet is looked at before the deadline: a red main must not park the issue.
    const handled = saved(recOf(d, key)).handledFailSha ?? {};
    const fresh = failing.filter((f) => handled[f.pr.url] !== f.sha);
    if (fresh.length) {
      const out = await ownChecksFailed(d, key, fresh);
      if (out !== null) return out;
    }
    const left = deadline - d.now().getTime();
    if (left <= 0) {
      const open = prs.filter((p) => !(p.merged && p.mergeCommit)).map((p) => p.url);
      return park(d, key, `the pull request ${open.join(', ')} was not merged within ${d.mergeWaitMin} minutes. The worker merges nothing; the merge agent may be holding it (a conflict, a failing check, or a label such as needs-operator, which only a person takes off).`, ['worker-parked']);
    }
    if (d.stopRequested()) return 'stopped';
    await d.waitMs(Math.min(pollMs, left));
  }
}

// ---------------------------------------------------------------- the proof window

/**
 * One pass over the issues waiting for proof. Merged issues wait for `windowOpen()` and are deployed together; issues
 * already deployed or proved carry on without waiting for the gap. 'nothing' when the pass could not move anything.
 */
async function proofPass(d: WorkerDeps): Promise<CycleResult | 'nothing'> {
  if (!awaitingProof(d.state).length) return 'nothing';
  let did = false;
  // A park that is due (its comment run was refused) comes first: such an issue does nothing else.
  for (const r of awaitingProof(d.state).filter((x) => saved(x).pendingPark)) {
    const pending = saved(r).pendingPark!;
    const out = await park(d, r.key, pending.reason, pending.labels);
    if (out === 'tripped') return out;
    if (out === 'worked') did = true;
  }
  // An issue the owner put back with --retry gets its worktrees and its comment before anything else is done with it.
  for (const r of awaitingProof(d.state).filter((x) => saved(x).retried && !saved(x).pendingPark)) {
    let out: Step;
    try {
      out = await resumeRetried(d, r.key);
    } catch (e) {
      out = await failure(d, r.key, e, 'retry');
    }
    if (out === 'stopped' || out === 'tripped' || out === 'halted') return out;
    if (out !== 'idle') did = true;
  }
  // One whose park is due, or whose retry step could not run yet, is left alone in this pass.
  const held = (x: IssueRecord): boolean => Boolean(saved(x).pendingPark || saved(x).retried);
  const waiting = awaitingProof(d.state).filter((x) => !held(x));
  const merged = waiting.filter((r) => r.stage === 'merged');
  if (merged.length && (await windowOpen(d))) {
    const ready: IssueRecord[] = [];
    for (const r of merged) {
      try {
        undeployable(r.changedFiles ?? []);
        rebuildTargets(r.changedFiles ?? []);
        ready.push(r);
      } catch (e) {
        await park(d, r.key, `the changed files of ${r.key} cannot be deployed: ${errText(e)}`, ['worker-parked']);
        did = true;
      }
    }
    if (ready.length) {
      const files = unique(ready.flatMap((r) => r.changedFiles ?? []));
      let deployed: string[] = [];
      try {
        // Nothing that runs changed (tests, docs only): no rebuild, and no proof window used up.
        if (rebuildTargets(files).length) deployed = (await d.deploy.deployLocal(files)).deployed;
      } catch (e) {
        const keys = ready.map((r) => r.key).join(', ');
        // The rebuild command failed or the rebuilt stack does not work (the earlier images are back, or it is down):
        // the worker stops, the owner looks.
        if (e instanceof DeployStopError) return halt(d, `${errText(e)} The rebuild was for ${keys}; no attempt was counted against them.`);
        // Nothing was rebuilt, for a reason that is the machine's: no attempt for any issue, a wait, a stop if it goes on.
        if (e instanceof EnvironmentFault) return environmentFault(d, `the local Sand Bench rebuild for the proof of ${keys} was refused: ${errText(e)}`);
        // An error of no known kind (a build that fails is a DeployStopError). Bounded: one proof attempt for every issue
        // of the pass (the third parks it), and the loop moves on to picks.
        const reason = `the local Sand Bench rebuild for the proof failed: ${errText(e)}`;
        log(d, reason);
        for (const r of ready) {
          const out = await failAttempt(d, r.key, reason, 'merged');
          if (out === 'tripped') return out;
        }
        return 'worked';
      }
      if (deployed.length) environmentWorked(d);
      const sha = deployedSha(d, ready);
      for (const r of ready) {
        const mine = rebuildTargets(r.changedFiles ?? []);
        put(d, r.key, 'deployed', {}, {
          deploy: { deployed: deployed.filter((t) => (mine as string[]).includes(t)), undeployable: undeployable(r.changedFiles ?? []), ...(sha ? { sha } : {}) },
        });
      }
      did = true;
    }
  }
  for (const r of awaitingProof(d.state).filter((x) => (x.stage === 'deployed' || x.stage === 'proved') && !held(x))) {
    if (d.stopRequested()) return 'stopped';
    if (d.breaker.tripped) return 'tripped';
    let out: CycleResult;
    try {
      out = await proveOne(d, r.key);
    } catch (e) {
      out = await failure(d, r.key, e, `proof (${recOf(d, r.key).stage})`);
    }
    if (out === 'stopped' || out === 'tripped' || out === 'halted') return out;
    // An environment fault (or Claude saying nothing) ends the cycle: nothing else is tried before the wait is over.
    if (out === 'idle' && backoffLeftMs(d.state, d.now()) > 0) return 'idle';
    if (out === 'idle') break; // the queue is busy or a run was refused: the others would meet the same
    did = true;
  }
  return did ? 'worked' : 'nothing';
}

/**
 * The Sand Bench main commit the rebuild used, read in an issue worktree (never the real checkout). No fetch: deployLocal
 * fetched origin/main before it built, and the worktrees share the refs, so a merge that lands during the build is not
 * named as built.
 */
function deployedSha(d: WorkerDeps, ready: IssueRecord[]): string {
  const wt = ready.map((r) => r.worktrees['sand-bench']).find((p): p is string => typeof p === 'string');
  if (!wt) return '';
  try {
    return d.exec('git', ['rev-parse', '--short', 'origin/main'], wt).trim();
  } catch (e) {
    log(d, `could not read the Sand Bench main commit after the rebuild: ${errText(e)}`);
    return '';
  }
}

async function windowOpen(d: WorkerDeps): Promise<boolean> {
  try {
    return (await d.deploy.windowOpen()) === true;
  } catch (e) {
    log(d, `the proof window check failed: ${errText(e)}`);
    return false;
  }
}

async function quiet(d: WorkerDeps): Promise<boolean> {
  try {
    return (await d.quietQueue()) === true;
  } catch {
    return false;
  }
}

/** The gate failed or the proof could not be made: comment, count, and wait for the next window (or park at the third). */
function proofFailed(d: WorkerDeps, key: string, failures: string[]): Promise<CycleResult> {
  return failAttempt(d, key, `the closing check did not pass, so ${key} stays In Progress:\n- ${failures.join('\n- ')}`, 'merged', {
    registered: undefined,
    run: undefined,
    linkedPending: undefined,
    linkedRun: undefined,
    recordPosted: undefined,
    deploy: undefined,
  });
}

/**
 * Sorts case keys by where each of them runs, one group for each application and environment, in the order they
 * first appear. The engine is asked once per key which application the case belongs to and which environment it names
 * for itself; the place comes from the worker's own table (`LOCAL_STACKS` in engine.ts):
 * - a case that names nothing, its application's default, or a name the table does not list for its application runs
 *   on the default (so no case is ever run on an environment outside the table, whatever it names);
 * - a case that names another environment of its application's rows (the staging copy of the Test Engine) runs there,
 *   and only when the engine lists that environment as `active` and does not have its stack as anything but `up`. The
 *   engine's list of environments is read for that, once per call at most and not at all when no case needs it. An
 *   environment that is not listed or not active, one whose stack the engine has as `down`, `tearing_down`,
 *   `deploying` or any other state that is not `up` (the entry stays `active` all the while; an entry that names no
 *   state says nothing and is no error), and a list that cannot be read, is an error that names the case, the
 *   environment and what is wrong: such a case is never run on the default in its place, and nothing is queued on a
 *   stack that is not up (the engine would refuse the run, or deploy the stack itself first).
 * A case the engine does not know, an answer that names no application, an engine that cannot be asked and an
 * application without a row all throw too, naming the case and what was missing: a case is never run on Sand Bench
 * because its own application could not be told. With `leftOut` a case that cannot be placed is reported and left out
 * instead (the linked cases, which never hold an issue back).
 */
async function placesOf(d: WorkerDeps, keys: string[], leftOut?: (caseKey: string, why: string) => void): Promise<Place[]> {
  const places: Place[] = [];
  // One read for the whole call, kept with its outcome: a list that could not be read is not asked for again.
  let list: Promise<ListedEnvironment[]> | undefined;
  for (const k of keys) {
    try {
      const home = await d.engine.homeOf(k);
      const first = localStackOf(home.application);
      if (!first) {
        const known = unique(LOCAL_STACKS.map((s) => s.application)).join(' and ');
        throw new Error(`the case ${k} belongs to the application ${home.application}, and the worker has no local environment to run that application's cases on (it has one for ${known})`);
      }
      const stack = (home.environment === undefined ? undefined : stackOf(first.application, home.environment)) ?? first;
      let url: string | undefined;
      if (stack !== first) {
        const names = `the case ${k} names the environment ${stack.environment} (${stack.name})`;
        let all: ListedEnvironment[];
        try {
          all = await (list ??= d.engine.environments());
        } catch (e) {
          throw new Error(`${names}, and whether the engine has that environment could not be told, so the case was not run: ${errText(e)}`);
        }
        const entry = all.find((x) => x.key === stack.environment);
        if (!entry) {
          throw new Error(`${names}, and the engine does not list that environment, so the case was not run.${stack.deploy ? ` The worker does not deploy it; a person does, with: ${stack.deploy}` : ''}`);
        }
        if (entry.status !== 'active') {
          throw new Error(`${names}, and the engine lists that environment with the status "${entry.status}", not "active", so the case was not run`);
        }
        // An active entry does not say that the stack runs: the engine tears a stack it looks after down when nothing
        // has used it for a while, and says so here.
        if (entry.state !== undefined && entry.state !== 'up') {
          throw new Error(
            `${names}, and the engine has that environment as "${entry.state}", not "up", so the case was not run.${stack.deploy ? ` The worker does not deploy it; a person does, with: ${stack.deploy}` : ''}`,
          );
        }
        url = entry.baseUrl;
      }
      const place = places.find((p) => p.app === stack.application && p.env === stack.environment);
      if (place) place.keys.push(k);
      else places.push({ app: stack.application, env: stack.environment, keys: [k], ...(url === undefined ? {} : { url }) });
    } catch (e) {
      if (!leftOut) throw e;
      leftOut(k, errText(e));
    }
  }
  return places;
}

/**
 * The application and environment of the case-fix run for cases of one run that failed: those of the run they failed
 * in, so a case that failed on the staging copy is fixed on the staging copy. A run saved without them does not say,
 * so the engine is asked (and may name more than one place).
 */
async function fixPlacesOf(d: WorkerDeps, run: QueuedRun, failing: string[]): Promise<Place[]> {
  return run.app !== undefined && run.env !== undefined ? [{ app: run.app, env: run.env, keys: failing }] : placesOf(d, failing);
}

async function proveOne(d: WorkerDeps, key: string): Promise<CycleResult> {
  if (recOf(d, key).stage === 'deployed') {
    const out = await rerun(d, key);
    if (out !== 'continue') return out;
    if (d.stopRequested()) return 'stopped';
  }
  return closeIfProven(d, key);
}

/** deployed -> proved: roll the new cases in, rerun waiting and new cases, release what passed (linked cases run at proved). */
async function rerun(d: WorkerDeps, key: string): Promise<Step> {
  let r = recOf(d, key);
  const s = saved(r);
  // Asked once, before the first thing this step needs the engine or the local Sand Bench for (a roll-in, a run).
  let asked = false;
  const notReady = async (): Promise<CycleResult | null> => {
    if (asked) return null;
    if (!(await environmentOk(d))) {
      return environmentFault(d, `the engine or the local Sand Bench did not answer its health check, so nothing was rerun for ${key} (the log line before this one names which)`);
    }
    asked = true;
    return null;
  };
  if (!s.registered) {
    const files = (r.catalogueFiles ?? []).filter((f) => f.trim() !== '');
    if (files.length) {
      const src = r.worktrees.engine;
      if (!src) return proofFailed(d, key, ['the engine worktree that holds the new cases is gone, so they cannot be rolled into the engine']);
      // What is copied into the running engine must be main's content, not the PR branch's (main may have changed
      // the same file since the branch was cut): never copy when that cannot be shown.
      const notMain = bringToMain(d, src, files);
      if (notMain) {
        // Commits of a round that was never pushed stand in the way: no further attempt can change that, and the worker
        // discards nothing, so the issue stops here with the cause in plain words (no proof attempt is spent).
        if (notMain.fastForward !== undefined && s.roundNotPushed?.engine) {
          return park(d, key, unpushedRoundWhy(key, r, notMain.fastForward), ['worker-parked']);
        }
        return proofFailed(d, key, [notMain.why]);
      }
      const down = await notReady();
      if (down) return down;
      // registerCatalogue pauses the workers and restarts the engine: only on a quiet queue (checked right before).
      if (!(await quiet(d))) return 'idle';
      try {
        await d.deploy.registerCatalogue(files, [...(r.newCaseKeys ?? [])], src);
      } catch (e) {
        // Refused before anything was copied because the engine image is behind main: the machine's fault, not the issue's.
        if (e instanceof EnvironmentFault) return environmentFault(d, `rolling the new cases of ${key} into the engine was refused: ${errText(e)}`);
        return proofFailed(d, key, [`rolling the new cases into the engine failed: ${errText(e)}`]);
      }
    }
    r = put(d, key, 'deployed', {}, { registered: true });
    if (d.stopRequested()) return 'stopped';
  }

  let waitingCases: string[];
  try {
    waitingCases = casesWaitingOn(d.knownDefects.read(), key);
  } catch (e) {
    return proofFailed(d, key, [`the cases waiting on ${key} could not be read from the known-defect lists: ${errText(e)}`]);
  }
  const newKeys = r.newCaseKeys ?? [];
  const linked = (r.linkedCases ?? []).filter((k) => !waitingCases.includes(k) && !newKeys.includes(k));
  // The gated run: the cases waiting on the issue first, then the new ones. Linked cases get their own run at proved.
  // A run is for one application and one environment, so the cases are sorted by where each of them runs (`placesOf`)
  // and every application and environment gets a run of its own.
  const keys = unique([...waitingCases, ...newKeys]);
  const status = new Map<string, CaseStatus>();
  const runWait = d.runWaitMin ?? DEFAULT_RUN_WAIT_MIN;
  let runs = runsOf(saved(r).run);
  // A failed attempt keeps no run of this step, as a failed closing check keeps none: when a lookup or a queueing fails,
  // or an environment of its own does not answer, and the attempt is counted, the runs saved so far are taken out of the
  // record with it, so the next attempt (also one after a park and `--retry`) queues every case afresh and reads no
  // result from before the failure. `failure` does both in one save, and clears nothing where it counts nothing. A stop
  // or a crash is no failed attempt: the saved runs stay, and the restart waits for them.
  const attemptFailed = (e: unknown): Promise<CycleResult> => failure(d, key, e, 'proof (deployed)', { run: undefined });
  if (keys.length) {
    const down = await notReady();
    if (down) return down;
    // Only the cases no saved run holds are queued: a restart waits for the runs it finds and queues none of them again.
    const open = keys.filter((k) => !runs.some((run) => run.keys.includes(k)));
    if (open.length) {
      let places: Place[];
      try {
        // Every case is asked about before anything is queued: one case without a place means no run at all.
        places = await placesOf(d, open);
      } catch (e) {
        // While the engine or the local Sand Bench is down the question says nothing about the issue: a wait, no attempt.
        if (!(await environmentOk(d))) return environmentFault(d, masked(d, `where the cases of ${key} run could not be told, so nothing was queued: ${errText(e)}`));
        return attemptFailed(e);
      }
      // The check above covers the engine and the local Sand Bench, which every issue needs. An environment that is not
      // its application's default is asked itself, before anything is queued: a run on one that is down would only fail
      // its cases for a reason that is not theirs, and they would go to the fixer. A no is this issue's counted attempt
      // and never an environment fault: such an environment is down for the issues that need it only, so the worker
      // neither waits nor stops for it (the third attempt parks the issue, and a person brings the environment up).
      for (const p of places) {
        if (!(await ownEnvironmentOk(d, p))) return attemptFailed(new Error(notAnswering(p, `did not answer its health check, so nothing was queued for ${key}`)));
      }
      for (const p of places) {
        let id: string;
        try {
          id = await d.engine.queueRun(p.keys, p.app, p.env);
        } catch (e) {
          return attemptFailed(e);
        }
        // Saved as soon as it is queued: a worker that stops or dies before the next one waits for it after the restart.
        runs = [...runs, queuedOn(id, p)];
        r = put(d, key, 'deployed', {}, { run: toSave(runs) });
      }
      if (d.stopRequested()) return 'stopped';
    }
    for (const run of runs) for (const k of run.keys) status.set(k, 'inconclusive');
    for (const [i, run] of runs.entries()) {
      // A stop is honoured between two waits: the runs stay saved and are read again.
      if (i > 0 && d.stopRequested()) return 'stopped';
      // An empty or partial answer leaves the missing cases inconclusive: never a pass.
      for (const res of await d.engine.waitRun(run.id, runWait, [...run.keys])) if (run.keys.includes(res.key)) status.set(res.key, res.status);
      // A case with no result while the engine or the local Sand Bench is down says nothing about the issue: the runs stay
      // saved, no attempt is counted, and the same runs are read again after the wait. A run on an environment of its
      // own (the staging copy) that does not answer is not that: it is this issue's counted attempt, as before the run,
      // and it keeps no run, so nothing a stack that went down gave is read later and nothing of it goes to the fixer.
      if (run.keys.some((k) => status.get(k) === 'inconclusive')) {
        if (!(await environmentOk(d))) {
          return environmentFault(d, `the engine or the local Sand Bench stopped answering during the run ${run.id} for ${key}, so its cases have no result`);
        }
        if (!(await ownEnvironmentOk(d, run))) {
          return attemptFailed(new Error(notAnswering(run, `stopped answering during the run ${run.id} for ${key}, so its cases have no result`)));
        }
      }
    }
    // Only a case that ran and failed goes to the fixer: one that was skipped or has no result is not a wrong test, and
    // the fixer must never be asked to repair cases that fail only because something is down.
    for (const run of runs) {
      const failing = run.keys.filter((k) => status.get(k) === 'failed');
      if (!failing.length) continue;
      // Stale or wrong cases go through the engine's existing case-fix path, on the application and environment of their
      // run; the re-read result is what counts. One call that cannot be made does not hold the next run's back.
      try {
        for (const p of await fixPlacesOf(d, run, failing)) {
          const fixRun = await d.queueCaseFix(p.keys, p.app, p.env);
          for (const res of await d.engine.waitRun(fixRun, runWait, [...p.keys])) if (p.keys.includes(res.key)) status.set(res.key, res.status);
        }
      } catch (e) {
        log(d, `${key}: the case-fix path could not be used: ${errText(e)}`);
      }
    }
  }
  const of = (k: string): CaseStatus => status.get(k) ?? 'inconclusive';
  // What the record says a case was run with is where its run really was queued.
  const howOf = (k: string): string => {
    const run = runs.find((x) => x.keys.includes(k));
    return run ? `an engine run on ${stackNameOf(run)}` : HOW_BEFORE_PROOF;
  };
  // The new cases get this pass's results; the waiting cases are (re)listed from this pass, never twice.
  const tests: TestRecord[] = r.tests
    .filter((t) => t.kind !== 'catalogue' || newKeys.includes(t.name))
    .map((t) => (t.kind === 'catalogue' ? { ...t, status: of(t.name), how: howOf(t.name) } : t));
  for (const k of waitingCases.filter((x) => !newKeys.includes(x))) {
    tests.push({ name: k, kind: 'catalogue', path: 'engine catalogue (waiting on this issue)', status: of(k), how: howOf(k) });
  }
  const passedWaiting = waitingCases.filter((k) => of(k) === 'passed');
  for (const k of passedWaiting) {
    try {
      await d.engine.clearTriage(k);
    } catch (e) {
      log(d, `${key}: the triage of ${k} could not be cleared: ${errText(e)}`);
    }
  }
  let followUpPrs = r.followUpPrs ?? [];
  let followUpNote = '';
  if (waitingCases.length && passedWaiting.length === waitingCases.length) {
    try {
      const pr = await d.knownDefects.releaseAndOpenPr(key);
      if (pr) {
        followUpPrs = [...followUpPrs.filter((p) => p.url !== pr.url), pr];
        followUpNote = `The known-defect lines of ${key} are released in the follow-up pull request ${pr.url} (merged separately).`;
      }
    } catch (e) {
      log(d, `${key}: the known-defect lines could not be released: ${errText(e)}`);
      followUpNote = `The known-defect lines of ${key} could not be released yet (${errText(e)}).`;
    }
  }
  const fixedCases = unique([...passedWaiting, ...(saved(r).result?.kind === 'test-fix' ? newKeys.filter((k) => of(k) === 'passed') : [])]);
  // The gated outcome is saved first: a stop or restart during the linked run never repeats it.
  put(d, key, 'proved', { tests, fixedCases, followUpPrs }, { linked: undefined, linkedPending: linked.length ? linked : undefined, linkedRun: undefined, followUpNote });
  // The proof environment carried a whole rerun: a run of faults before it is over.
  if (asked) environmentWorked(d);
  return 'continue';
}

/**
 * The cases the review linked to the issue: rerun at proved in runs of their own (one per application and environment,
 * as in the gated run), after the gated outcome is saved and before the record is posted; a stop is honoured before
 * each wait. Best effort: their results go into the record; a case that cannot be placed (its application cannot be
 * told, the environment it names is not there or not up), and a run that cannot be queued or read, or whose own
 * environment does not answer, is "not run". They never fail the proof or the gate (an unknown key must not make the
 * engine refuse the gated run).
 */
async function rerunLinked(d: WorkerDeps, key: string, linked: string[], runWait: number): Promise<Record<string, string> | 'stopped'> {
  const out: Record<string, string> = Object.fromEntries(linked.map((k) => [k, 'not run']));
  if (!linked.length) return out;
  try {
    // Saved before they are waited for: a restart waits for the same runs instead of queueing them again.
    let runs = runsOf(saved(recOf(d, key)).linkedRun);
    const open = linked.filter((k) => !runs.some((run) => run.keys.includes(k)));
    if (open.length) {
      const places = await placesOf(d, open, (k, why) => log(d, `${key}: the linked case ${k} was not rerun: ${why}`));
      for (const p of places) {
        // A run the engine refuses, or one whose own environment does not answer (nothing is queued on it then), leaves
        // its own cases "not run"; the runs of the other places still count.
        try {
          if (!(await ownEnvironmentOk(d, p))) throw new Error(`${stackNameOf(p)} does not answer its health check`);
          runs = [...runs, queuedOn(await d.engine.queueRun(p.keys, p.app, p.env), p)];
          put(d, key, recOf(d, key).stage, {}, { linkedRun: toSave(runs) });
        } catch (e) {
          log(d, `${key}: the linked cases of the application ${p.app} (environment ${p.env}) could not be rerun: ${errText(e)}`);
        }
      }
    }
    for (const run of runs) {
      if (d.stopRequested()) return 'stopped';
      const mine = run.keys.filter((k) => linked.includes(k));
      const results = await d.engine.waitRun(run.id, runWait, [...run.keys]);
      for (const k of mine) out[k] = 'inconclusive';
      for (const res of results) if (mine.includes(res.key)) out[res.key] = res.status;
    }
    // As in the gated run: only a case that ran and failed goes to the fixer, on the application of its run.
    const toFix = runs.map((run) => ({ run, failing: run.keys.filter((k) => out[k] === 'failed') })).filter((x) => x.failing.length > 0);
    // One look at the stop, before the first case-fix call, and none between the calls: what a call gave is held
    // here only, so a stop after it would lose that result and the restart would send the same cases to the fixer again.
    if (toFix.length && d.stopRequested()) return 'stopped';
    for (const { run, failing } of toFix) {
      for (const p of await fixPlacesOf(d, run, failing)) {
        const fixRun = await d.queueCaseFix(p.keys, p.app, p.env);
        for (const res of await d.engine.waitRun(fixRun, runWait, [...p.keys])) if (p.keys.includes(res.key)) out[res.key] = res.status;
      }
    }
  } catch (e) {
    log(d, `${key}: the linked cases could not be rerun: ${errText(e)}`);
  }
  return out;
}

/** Why the engine worktree does not hold main's content. `fastForward`: what git said when it was the fast-forward it refused. */
interface NotMain {
  why: string;
  fastForward?: string;
}

/**
 * Brings the engine worktree to origin/main (`fetch`, then `merge --ff-only`: main holds the merged branch head, so the
 * worktree stays on its own branch) and checks that the files to copy are exactly main's. Returns why not, or null.
 */
function bringToMain(d: WorkerDeps, wt: string, files: string[]): NotMain | null {
  const notBrought = (e: unknown): string =>
    `the engine worktree could not be brought to origin/main (git fetch and a fast-forward merge), so the new cases were not rolled into the engine: ${errText(e)}`;
  try {
    d.exec('git', ['fetch', 'origin', 'main'], wt);
  } catch (e) {
    return { why: notBrought(e) };
  }
  try {
    d.exec('git', ['merge', '--ff-only', 'origin/main'], wt);
  } catch (e) {
    return { why: notBrought(e), fastForward: errText(e) };
  }
  try {
    d.exec('git', ['diff', '--quiet', 'origin/main', '--', ...files], wt);
  } catch (e) {
    const differs = (e as { status?: unknown } | null)?.status === 1;
    return {
      why: differs
        ? `after the update the catalogue files in the engine worktree still differ from origin/main (${files.join(', ')}), so they were not rolled into the engine`
        : `the catalogue files could not be compared with origin/main, so they were not rolled into the engine: ${errText(e)}`,
    };
  }
  return null;
}

/**
 * Why the proof stops for good when the engine worktree cannot be fast-forwarded to main and a round ran in it that was
 * never pushed (its pull request was merged while the round ran, see `keepWhatWasPushed`). The commits of that round
 * are on the local branch, main does not hold them, and so git refuses the fast-forward every time: a proof attempt
 * would change nothing. The worker resets, deletes and forces nothing to get past them; a person moves them out of the
 * way. With the branch renamed, `--retry` makes the worktree again on a new branch of the old name, cut from main.
 */
function unpushedRoundWhy(key: string, r: IssueRecord, gitSaid: string): string {
  const pr = r.prs.find((p) => p.repo === 'engine');
  const branch = saved(r).branches?.engine;
  const rename = branch ? `git branch -m ${branch} ${branch}-not-pushed` : 'rename the branch of the issue so that its name ends in -not-pushed';
  return (
    `the test engine pull request${pr ? ` ${pr.url}` : ''} was merged while a round of the worker was still running. ` +
    'The commits of that round were never pushed and are still in the engine worktree, so git cannot fast-forward it to main and the new cases cannot be rolled into the engine ' +
    `(git said: ${gitSaid}). The worker never discards commits. What was merged is recorded as it was pushed; only the proof is held up. ` +
    `To let it go on, with the worker stopped: in the test engine checkout move those commits out of the way by renaming their branch (${rename}), ` +
    `take worker-parked off the issue in Jira, and run --retry ${key}. The worker then makes the worktree again from main and starts the proof over.`
  );
}

/** What the record says under "Verified on" when no case ran on the deployed build: unit tests alone never name a build as verified. */
export const NOT_RUN_ON_BUILD = 'Not run on the deployed build: unit tests ran on the branch before the merge';

/** A case with this result ran on the build; one that was skipped, has no result or was never queued did not. */
const ranOnBuild = (status: unknown): boolean => status === 'passed' || status === 'failed';

/**
 * The record text says what was and was not deployed; files `deployLocal` cannot deploy are never claimed as verified.
 * A build is named only when a case ran on it: a new or waiting case of the gated run (passed or failed: the Tests
 * section says which, and a failed one keeps the issue open), or a linked case that passed (a linked case never holds
 * the close back, so one that failed is no check). With unit tests alone the record says `NOT_RUN_ON_BUILD` and nothing
 * else: the rebuild happened, but nothing was run on it.
 */
function verifiedOn(r: IssueRecord): string {
  const s = saved(r);
  const runs = runsOf(s.run);
  const gated = runs.length > 0 && r.tests.some((t) => t.kind === 'catalogue' && ranOnBuild(t.status));
  const linked = Object.values(s.linked ?? {}).some((v) => v === 'passed');
  if (!gated && !linked) return NOT_RUN_ON_BUILD;
  const parts: string[] = [];
  if (r.prs.some((p) => p.repo === 'sand-bench')) {
    // The commit read right after the rebuild, not main as it is when the record is written.
    const sha = s.deploy?.sha ?? '';
    const built = s.deploy?.deployed ?? [];
    parts.push(`the local Sand Bench at main${sha ? ` ${sha}` : ''}, ${built.length ? `rebuilt: ${built.join(' and ')}` : 'nothing rebuilt (no change that runs)'}`);
  }
  const notDeployed = s.deploy?.undeployable ?? [];
  if (notDeployed.length) parts.push(`not deployed (${notDeployed.length} file${notDeployed.length > 1 ? 's' : ''}): ${notDeployed.join(', ')}`);
  // A run saved with its application says where it ran; a run the earlier code saved is named as it always was.
  for (const run of runs) parts.push(`engine run ${run.id}${run.app === undefined ? '' : ` on ${stackNameOf(run)}`}`);
  if (r.prs.some((p) => p.repo === 'engine')) parts.push(`the test engine on main${(r.catalogueFiles ?? []).length ? ', new cases rolled in' : ''}`);
  return parts.join('; ') || 'not recorded';
}

/** Only the worker's own comment can be the record: an owner's comment that has the headings does not count. */
function workerRecord(record: string | null): string | null {
  if (typeof record !== 'string') return null;
  return stripTags(record).trimStart().startsWith('Jira worker:') ? record : null;
}

/** proved -> closed: the record from facts, the read-back, the gate, and only then the close. */
async function closeIfProven(d: WorkerDeps, key: string): Promise<CycleResult> {
  let r = recOf(d, key);
  let s = saved(r);
  const result = s.result;
  const c = candidateOf(r);
  const engineFiles = s.engineFiles ?? [];
  const gone = s.deleted ?? { sandBench: [], engine: [] };
  const mark = (f: string, deleted: string[]): string => (deleted.includes(f) ? `${f} (deleted)` : f);
  // The record lists every changed file, a deletion marked as one.
  const changedFiles = [...(r.changedFiles ?? []).map((f) => mark(f, gone.sandBench)), ...engineFiles.map((f) => `test engine: ${mark(f, gone.engine)}`)];
  if (!s.recordPosted && s.linkedPending?.length) {
    const results = await rerunLinked(d, key, s.linkedPending, d.runWaitMin ?? DEFAULT_RUN_WAIT_MIN);
    if (results === 'stopped') return 'stopped';
    r = put(d, key, 'proved', {}, { linked: results, linkedPending: undefined, linkedRun: undefined });
    s = saved(r);
    if (d.stopRequested()) return 'stopped';
  }
  if (!s.recordPosted) {
    const linked = Object.entries(s.linked ?? {}).map(([k, v]) => `${k} ${v}`);
    const dropped = s.droppedKeys?.length ? `Case keys the implement run reported but its diff does not add (not counted): ${s.droppedKeys.join(', ')}.` : '';
    // What was done is the review's plan, alone and whole; what the proof found goes into notes of its own, so no note
    // can push the plan out of the record. Without a plan the record says so and the check below refuses it.
    const plan = typeof result?.plan === 'string' ? result.plan : '';
    const notes = [s.followUpNote ?? '', linked.length ? `Linked cases, rerun outside the closing check: ${linked.join(', ')}.` : '', dropped].filter(Boolean);
    await d.stages.postRecord(c, {
      prs: r.prs,
      tests: r.tests,
      changedFiles,
      fixedCases: r.fixedCases,
      verifiedOn: verifiedOn(r),
      ...(plan.trim() ? { summary: plan } : {}),
      ...(notes.length ? { notes } : {}),
    });
    r = put(d, key, 'proved', {}, { recordPosted: true });
    if (d.stopRequested()) return 'stopped';
  }
  const back = await d.stages.readBack(c);
  // Only the worker's own close step, after the check below has passed, may move the issue to Done. One that is Done
  // already (and not by a close run of this worker that got as far as its transition and then failed) was moved outside
  // the check: it is not closed by the worker and goes to the owner.
  if (back.done !== false && !saved(r).closeStarted) {
    return park(
      d,
      key,
      `${key} was already Done in Jira (status "${back.status}") before the worker's closing check ran: its status was changed outside the check, so the worker did not close it and added no worker-done. The work the worker did is in its comments above; the owner decides whether the issue stays Done.`,
      ['needs-owner'],
    );
  }
  const commitsOnMain: Record<string, boolean> = {};
  for (const pr of r.prs) {
    const commit = pr.mergeCommit?.trim();
    if (!pr.merged || !commit) continue;
    const wt = r.worktrees[pr.repo];
    try {
      commitsOnMain[commit] = wt ? (await d.repos.onMain(wt, commit)) === true : false;
    } catch (e) {
      log(d, `${key}: could not check ${commit} against main: ${errText(e)}`);
      commitsOnMain[commit] = false;
    }
  }
  // A deleted test file proves nothing (the checks before the PR already refuse one; this keeps the gate's input honest).
  const changedTestFiles = [
    ...(r.changedFiles ?? []).filter((f) => SAND_BENCH_TEST.test(f) && !gone.sandBench.includes(f)),
    ...engineFiles.filter((f) => (CATALOGUE_FILE.test(f) || f.startsWith('tests/')) && !gone.engine.includes(f)),
  ];
  const gate = evaluateCloseGate({
    prs: r.prs,
    requiredRepos: [...(result?.repos ?? [])],
    commitsOnMain,
    tests: r.tests,
    changedTestFiles,
    record: workerRecord(back.record),
    descriptionComplete: back.descriptionComplete === true,
  });
  if (!gate.ok) {
    const failing = r.tests.filter((t) => t.kind === 'catalogue' && t.status !== 'passed').map((t) => t.name);
    if (failing.length) log(d, `${key}: cases not passing: ${failing.join(', ')}`);
    return proofFailed(d, key, gate.failures);
  }
  // Label, comment, transition. If the transition fails the issue stays at proved with its record posted: the next pass
  // reads it back and runs the close again, without posting the record a second time.
  let out: { labels: string[] };
  // Saved before the run: a close that moved the issue and then failed is the worker's own, so the next pass runs the
  // close again instead of parking the issue as "already Done".
  put(d, key, 'proved', {}, { closeStarted: true });
  try {
    out = await d.stages.close(c);
  } catch (e) {
    // The close sets the label before it posts and transitions, so a close that ran and failed most likely left
    // worker-done on the issue: the next stage's label list must include it, or its own label check rejects the list.
    // A refused close run (the hourly limit) did nothing in Jira, so nothing is carried and no close has started.
    if (e instanceof StageNotRunError) put(d, key, 'proved', {}, { closeStarted: undefined });
    else put(d, key, 'proved', {}, { labels: unique([...c.labels, 'worker-done']) });
    throw e;
  }
  put(d, key, 'closed', {}, { labels: out.labels });
  log(d, `${key}: closed`);
  await removeWorktrees(d, key);
  return 'worked';
}
