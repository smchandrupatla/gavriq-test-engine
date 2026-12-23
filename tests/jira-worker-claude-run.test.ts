import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CircuitBreaker,
  RunBudget,
  StageResultError,
  defaultSpawn,
  disallowedFor,
  isEmptyFailure,
  makeRunner,
  parseStageResult,
  readRuleFor,
  toolsFor,
  type RunResult,
  type SpawnLike,
  type StageName,
} from '../apps/jira-worker/src/claude-run.js';

const ATL = 'mcp__claude_ai_Atlassian_MCP__';
const READS = [`${ATL}searchJiraIssuesUsingJql`, `${ATL}getJiraIssue`, `${ATL}listJiraIssueComments`];
const ALL_STAGES: StageName[] = ['pick', 'review', 'claim', 'implement', 'diff-review', 'record', 'close', 'read-back', 'note'];

const failed = (text = '', exitCode = 1): RunResult => ({ ok: false, text, exitCode });
const passed = (text = 'done'): RunResult => ({ ok: true, text, exitCode: 0 });

interface Call { cmd: string; args: string[]; opts: { cwd?: string; timeoutMs: number; input: string } }

function fakeSpawn(reply: { exitCode?: number; stdout?: string; stderr?: string } = {}): { spawn: SpawnLike; calls: Call[] } {
  const calls: Call[] = [];
  const spawn: SpawnLike = async (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { exitCode: reply.exitCode ?? 0, stdout: reply.stdout ?? '', stderr: reply.stderr ?? '' };
  };
  return { spawn, calls };
}

// ---------------------------------------------------------------- parseStageResult

test('parseStageResult reads the last result block', () => {
  const text = [
    'Thinking it over. An example of the format is <result>{"verdict":"example"}</result> but that is not my answer.',
    'Final answer:',
    '<result>',
    '{"verdict": "ready", "labels": ["worker-reviewed"], "n": 2}',
    '</result>',
  ].join('\n');
  assert.deepEqual(parseStageResult<{ verdict: string; labels: string[]; n: number }>(text), {
    verdict: 'ready',
    labels: ['worker-reviewed'],
    n: 2,
  });
});

test('parseStageResult throws StageResultError when there is none', () => {
  assert.throws(() => parseStageResult('all done, no block here'), StageResultError);
  assert.throws(() => parseStageResult(''), StageResultError);
  assert.throws(() => parseStageResult('<result>{"unfinished": true}'), StageResultError);
});

test('parseStageResult throws StageResultError when the last block is not valid JSON, even if an earlier one was', () => {
  assert.throws(
    () => parseStageResult('<result>{"fine": true}</result> then <result>{not json}</result>'),
    (e: unknown) => e instanceof StageResultError && e instanceof Error,
  );
});

test('parseStageResult finds the real block when an unclosed <result> is mentioned in prose before it', () => {
  assert.deepEqual(parseStageResult('I will end with a <result> block.\n<result>{"a":1}</result>'), { a: 1 });
  assert.deepEqual(
    parseStageResult('The format is <result>…</result>, and I close with <result>{"a":2}</result>'),
    { a: 2 },
  );
  assert.throws(() => parseStageResult('Prose with a lone <result> and no end'), StageResultError);
  assert.throws(() => parseStageResult('Only a closing </result> tag'), StageResultError);
  assert.throws(() => parseStageResult('</result> comes first, then <result> and nothing closes it'), StageResultError);
});

test('parseStageResult accepts a result block wrapped in a json code fence', () => {
  const want = { verdict: 'ready', n: 2 };
  const json = '{"verdict": "ready", "n": 2}';
  for (const body of [
    '```json\n' + json + '\n```',
    '```\n' + json + '\n```',
    '\n  ```json\r\n' + json + '\r\n```  \n',
    '```json' + json + '```',
  ]) {
    assert.deepEqual(parseStageResult(`Done.\n<result>${body}</result>`), want, JSON.stringify(body));
  }
  assert.throws(() => parseStageResult('<result>```json\n{not json}\n```</result>'), StageResultError, 'a fenced body that is not JSON still throws');
  assert.throws(() => parseStageResult('<result>```json\n```</result>'), StageResultError, 'an empty fence still throws');
});

// ---------------------------------------------------------------- circuit breaker

test('the breaker trips on three empty failures in a row and resets after a success', () => {
  const b = new CircuitBreaker();
  assert.equal(b.tripped, false);
  b.record(failed());
  b.record(failed('   \n'));
  assert.equal(b.tripped, false, 'two are not enough');
  b.record(passed());
  b.record(failed());
  b.record(failed());
  assert.equal(b.tripped, false, 'the success started the count again');
  b.record(failed());
  assert.equal(b.tripped, true);
  b.record(passed());
  assert.equal(b.tripped, false, 'any success resets');
});

test('a failure that still produced text, and a run that was never started, do not count as empty failures', () => {
  const b = new CircuitBreaker();
  b.record(failed());
  b.record(failed());
  b.record({ ok: false, text: '', exitCode: -1, notRun: true });
  assert.equal(b.tripped, false, 'a not-run result neither counts nor resets');
  b.record(failed());
  assert.equal(b.tripped, true, 'the not-run result did not reset the two before it');

  const c = new CircuitBreaker();
  c.record(failed());
  c.record(failed());
  c.record(failed('Error: max budget reached', 1));
  c.record(failed());
  assert.equal(c.tripped, false, 'Claude did answer once, so the run of empty failures was broken');
});

test('isEmptyFailure is true for a non-zero exit that said nothing, and for nothing else; the breaker counts exactly those (R81)', () => {
  const table: Array<[RunResult, boolean, string]> = [
    [failed(), true, 'exit 1, no text'],
    [failed(' \n\t'), true, 'exit 1, white space only'],
    [{ ok: false, text: '', exitCode: 2, stderr: 'Not logged in' }, true, 'what it wrote to stderr does not make it an answer'],
    [failed('Error: max budget reached'), false, 'it said something'],
    [{ ok: false, text: '', exitCode: 124 }, false, 'a timeout'],
    [{ ok: false, text: '', exitCode: -1, notRun: true }, false, 'not started'],
    [passed(), false, 'a success'],
    [{ ok: true, text: '', exitCode: 0 }, false, 'exit 0 with no text is not a failure'],
  ];
  for (const [r, want, why] of table) {
    assert.equal(isEmptyFailure(r), want, why);
    const b = new CircuitBreaker();
    b.record(r);
    b.record(r);
    b.record(r);
    assert.equal(b.tripped, want, `three in a row: ${why}`);
  }
});

test('the breaker ignores timeouts: three exit-124 results in a row do not trip it', () => {
  const timeout: RunResult = { ok: false, text: '', exitCode: 124 };
  const b = new CircuitBreaker();
  b.record(timeout);
  b.record(timeout);
  b.record(timeout);
  assert.equal(b.tripped, false);

  // A timeout neither counts nor resets, exactly like a run that was never started.
  b.record(failed());
  b.record(failed());
  b.record(timeout);
  assert.equal(b.tripped, false);
  b.record(failed());
  assert.equal(b.tripped, true, 'the timeout between them did not reset the empty failures');

  // A command that could not start (127) is still an empty failure.
  const c = new CircuitBreaker();
  for (let i = 0; i < 3; i++) c.record({ ok: false, text: '', exitCode: 127 });
  assert.equal(c.tripped, true);
});

// ---------------------------------------------------------------- tool lists

test('implement has no mcp tool and pick has no write tool', () => {
  assert.equal(toolsFor('implement').some((t) => t.startsWith('mcp__')), false);
  assert.equal(toolsFor('diff-review').some((t) => t.startsWith('mcp__')), false);
  for (const stage of ['pick', 'read-back'] as const) {
    assert.deepEqual(toolsFor(stage), READS);
    assert.equal(toolsFor(stage).some((t) => /editJiraIssue|addOrEditJiraIssueComment|transitionJiraIssue/.test(t)), false);
  }
});

test('every stage gets exactly its tool list', () => {
  assert.deepEqual(toolsFor('pick'), READS);
  assert.deepEqual(toolsFor('read-back'), READS);
  assert.deepEqual(toolsFor('review'), [...READS, `${ATL}editJiraIssue`, `${ATL}addOrEditJiraIssueComment`]);
  // The record run only posts a comment; the note run posts a comment and sets labels (only editJiraIssue can).
  assert.deepEqual(toolsFor('record'), [...READS, `${ATL}addOrEditJiraIssueComment`]);
  assert.deepEqual(toolsFor('note'), [...READS, `${ATL}addOrEditJiraIssueComment`, `${ATL}editJiraIssue`]);
  // Labels are set only through editJiraIssue (the full list). The status is moved with transitionJiraIssue alone: the
  // connector has no primary tool that lists the transitions, so none is in the list.
  for (const stage of ['claim', 'close'] as const) {
    assert.deepEqual(
      toolsFor(stage),
      [...READS, `${ATL}addOrEditJiraIssueComment`, `${ATL}transitionJiraIssue`, `${ATL}editJiraIssue`],
      stage,
    );
  }
  assert.deepEqual(toolsFor('implement'), [
    'Read', 'Edit', 'Write', 'Grep', 'Glob',
    'Bash(git add:*)', 'Bash(git commit:*)', 'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)',
    'Bash(npm:*)', 'Bash(npx:*)', 'Bash(node:*)',
  ]);
  assert.deepEqual(toolsFor('diff-review'), ['Read', 'Grep', 'Glob', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)']);
});

test('only claim and close can change the status: no other stage holds a transition tool (R75)', () => {
  const holders = ALL_STAGES.filter((stage) => toolsFor(stage).some((t) => /transition/i.test(t)));
  assert.deepEqual(holders.sort(), ['claim', 'close']);
  // record runs before the closing check and note carries the most Jira-derived text: neither may move the issue.
  for (const stage of ['record', 'note', 'review', 'pick', 'read-back'] as const) {
    assert.equal(toolsFor(stage).includes(`${ATL}transitionJiraIssue`), false, stage);
    assert.equal(toolsFor(stage).includes(`${ATL}listJiraIssueTransitions`), false, stage);
  }
});

test('every Atlassian tool a stage holds is one the connector offers by name: none that is reached only through executeRead (live check 2026-12-24)', () => {
  // The six Jira tools of the claude.ai Atlassian connector that the worker uses. listJiraIssueTransitions is not a tool
  // of the connector: it is an operation behind executeRead, which no stage holds, so a run could never call it.
  const offered = ['searchJiraIssuesUsingJql', 'getJiraIssue', 'listJiraIssueComments', 'addOrEditJiraIssueComment', 'editJiraIssue', 'transitionJiraIssue'].map((t) => ATL + t);
  for (const stage of ALL_STAGES) {
    for (const t of toolsFor(stage)) {
      if (t.startsWith('mcp__')) assert.ok(offered.includes(t), `${stage}: ${t}`);
    }
    assert.equal(toolsFor(stage).some((t) => /listJiraIssueTransitions|executeRead|executeWrite|executeDestructive|discover/.test(t)), false, stage);
  }
});

test('no stage lists git push, gh or docker among its allowed tools', () => {
  for (const stage of ALL_STAGES) {
    for (const t of toolsFor(stage)) {
      assert.doesNotMatch(t, /git push|Bash\(gh|docker/, `${stage}: ${t}`);
    }
  }
});

const SERVER = 'mcp__claude_ai_Atlassian_MCP';
const CODE_DENY = ['Bash(git push:*)', 'Bash(gh:*)', 'Bash(docker:*)', 'Bash(curl:*)', 'Bash(wget:*)', 'Bash(ssh:*)', SERVER];
const NPM_WRITES = [
  'Bash(npm install:*)', 'Bash(npm i:*)', 'Bash(npm ci:*)', 'Bash(npm uninstall:*)', 'Bash(npm update:*)', 'Bash(npm link:*)',
  'Bash(npm add:*)', 'Bash(npm rm:*)', 'Bash(npm r:*)', 'Bash(npm un:*)', 'Bash(npm remove:*)', 'Bash(npm up:*)',
  'Bash(npm upgrade:*)', 'Bash(npm prune:*)', 'Bash(npm dedupe:*)', 'Bash(npm rebuild:*)', 'Bash(npm it:*)',
  'Bash(npm install-test:*)', 'Bash(npm install-ci-test:*)', 'Bash(npm cit:*)', 'Bash(npm ln:*)',
  'Bash(npm unlink:*)', 'Bash(npm in:*)', 'Bash(npm ins:*)', 'Bash(npm inst:*)', 'Bash(npm insta:*)', 'Bash(npm instal:*)',
  'Bash(npm isnt:*)', 'Bash(npm isnta:*)', 'Bash(npm isntal:*)', 'Bash(npm isntall:*)', 'Bash(npm udpate:*)',
  'Bash(npm clean-install:*)', 'Bash(npm ic:*)', 'Bash(npm install-clean:*)', 'Bash(npm isntall-clean:*)',
  'Bash(npm clean-install-test:*)', 'Bash(npm sit:*)', 'Bash(npm ddp:*)', 'Bash(npm rb:*)', 'Bash(npm audit fix:*)',
];

test('disallowedFor implement includes git push, gh and the Atlassian server', () => {
  const d = disallowedFor('implement');
  for (const must of ['Bash(git push:*)', 'Bash(gh:*)', SERVER]) assert.ok(d.includes(must), must);
  assert.deepEqual(d, [...CODE_DENY, ...NPM_WRITES]);
  assert.deepEqual(disallowedFor('diff-review'), [...CODE_DENY, 'Bash(git diff --output:*)']);
  d.push('Bash(rm:*)');
  assert.deepEqual(disallowedFor('implement'), [...CODE_DENY, ...NPM_WRITES], 'a caller gets a copy');
});

test('implement refuses the npm install family, because a worktree node_modules is a junction to the real checkout', () => {
  const d = disallowedFor('implement');
  for (const must of NPM_WRITES) assert.ok(d.includes(must), must);
});

const NO_LOCAL = ['Read', 'Grep', 'Glob', 'Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'];
const SECRET_READS = [
  'Read(**/.env*)', 'Read(//**/.env*)',
  'Read(logs/**)', 'Read(//**/logs/**)',
  'Read(**/*.pem)', 'Read(//**/*.pem)',
  'Read(**/.git/**)', 'Read(//**/.git/**)',
];

test('the six Jira stages that do not review refuse every local tool: no file read, no shell, no write, no web (R76)', () => {
  for (const stage of ['pick', 'claim', 'record', 'close', 'read-back', 'note'] as const) {
    assert.deepEqual(disallowedFor(stage), NO_LOCAL, stage);
    // And none of them is given a local tool: only the Atlassian connector.
    assert.equal(toolsFor(stage).every((t) => t.startsWith(ATL)), true, stage);
  }
});

test('the review keeps Read, Grep and Glob only: shell, writes and the web are refused, and so are secrets, logs, keys and .git wherever they are (R76)', () => {
  const d = disallowedFor('review');
  assert.deepEqual(d, ['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', ...SECRET_READS]);
  for (const kept of ['Read', 'Grep', 'Glob']) assert.equal(d.includes(kept), false, `${kept} is not refused outright`);
  // No bare file tool on the allow-list: a bare name there would pre-approve reads outside the working folders too.
  for (const bare of ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash']) assert.equal(toolsFor('review').includes(bare), false, bare);
  assert.equal(toolsFor('review').every((t) => t.startsWith(ATL)), true);
});

test('readRuleFor writes a folder as an absolute Read rule, drive letter and all, and refuses what cannot be one (R76)', () => {
  assert.equal(readRuleFor('D:\\smchandrupatla\\sbe-local-stack'), 'Read(//d/smchandrupatla/sbe-local-stack/**)');
  assert.equal(readRuleFor('D:/smchandrupatla/gte-jw-reference/'), 'Read(//d/smchandrupatla/gte-jw-reference/**)');
  assert.equal(readRuleFor('c:/Users/Dell/x y'), 'Read(//c/Users/Dell/x y/**)');
  assert.equal(readRuleFor('/srv/checkouts/engine'), 'Read(//srv/checkouts/engine/**)');
  // Not absolute, a whole drive or the root, or a pattern character in the path: no rule (the folder is still passed with --add-dir).
  for (const bad of ['', 'relative/path', './x', 'D:/', 'D:', '/', 'D:/a/*/b', 'D:/a/b?', 'D:/a/[b]', 'D:/a/!b', 'D:/a/../b', '\\\\server\\share\\x', '//server/share']) {
    assert.equal(readRuleFor(bad), null, JSON.stringify(bad));
  }
});

test('the runner gives the review one Read rule per added folder and gives no other stage one (R76)', async () => {
  const { spawn, calls } = fakeSpawn();
  const run = makeRunner({ spawn, lookup: () => 'claude' });
  const dirs = ['D:/smchandrupatla/sbe-local-stack', 'D:\\smchandrupatla\\gte-jw-reference'];
  await run({ stage: 'review', prompt: 'p', cwd: 'D:/logs/jira-worker.scratch', addDirs: dirs, budgetUsd: 5, timeoutMs: 1000 });
  const args = calls[0]!.args;
  const allowed = args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--disallowedTools'));
  assert.deepEqual(allowed, [...toolsFor('review'), 'Read(//d/smchandrupatla/sbe-local-stack/**)', 'Read(//d/smchandrupatla/gte-jw-reference/**)']);
  assert.deepEqual(args.slice(-4), ['--add-dir', dirs[0], '--add-dir', dirs[1]]);
  assert.equal(calls[0]!.opts.cwd, 'D:/logs/jira-worker.scratch');
  // The review with no folder gets no rule; another Jira stage never gets one, whatever it is handed.
  await run({ stage: 'review', prompt: 'p', budgetUsd: 5, timeoutMs: 1000 });
  await run({ stage: 'note', prompt: 'p', addDirs: dirs, budgetUsd: 1, timeoutMs: 1000 });
  for (const c of calls.slice(1)) {
    const a = c.args.slice(c.args.indexOf('--allowedTools') + 1, c.args.indexOf('--disallowedTools'));
    assert.equal(a.some((t) => t.startsWith('Read')), false, a.join(' '));
  }
  // A Jira stage other than the review never gets a folder added, even when a caller passes one.
  assert.equal(calls[2]!.args.includes('--add-dir'), false, 'note gets no added folder');
});

test('toolsFor hands out a copy, so a caller cannot change the list for the next run', () => {
  toolsFor('pick').push('Bash(rm:*)');
  assert.deepEqual(toolsFor('pick'), READS);
});

// ---------------------------------------------------------------- the runner

test('makeRunner passes the prompt on stdin and the allowed tools as flags', async () => {
  const { spawn, calls } = fakeSpawn({ stdout: '  all good\n<result>{"ok":true}</result>\n\n', stderr: 'noise' });
  const run = makeRunner({ spawn, lookup: () => '/opt/claude' });
  const res = await run({ stage: 'review', prompt: 'Review KAN-7 please', cwd: '/work/tree', budgetUsd: 2.5, timeoutMs: 90_000 });

  assert.equal(calls.length, 1);
  const call = calls[0]!;
  assert.equal(call.cmd, '/opt/claude');
  assert.equal(call.opts.input, 'Review KAN-7 please');
  assert.equal(call.opts.cwd, '/work/tree');
  assert.equal(call.opts.timeoutMs, 90_000);
  assert.deepEqual(call.args, [
    '-p',
    '--permission-mode', 'dontAsk',
    '--allowedTools', ...toolsFor('review'),
    '--disallowedTools', ...disallowedFor('review'),
    '--max-budget-usd', '2.5',
  ]);
  assert.equal(call.args.includes('Review KAN-7 please'), false, 'the prompt is never on the command line');
  assert.deepEqual(res, { ok: true, text: 'all good\n<result>{"ok":true}</result>', exitCode: 0, stderr: 'noise' });
});

test('the runner passes --disallowedTools for the stage', async () => {
  const { spawn, calls } = fakeSpawn();
  const run = makeRunner({ spawn, lookup: () => 'claude' });
  for (const stage of ALL_STAGES) await run({ stage, prompt: 'p', budgetUsd: 1, timeoutMs: 1000 });
  assert.equal(calls.length, ALL_STAGES.length);
  calls.forEach((c, i) => {
    const stage = ALL_STAGES[i]!;
    const from = c.args.indexOf('--disallowedTools');
    assert.notEqual(from, -1, stage);
    const to = c.args.indexOf('--max-budget-usd');
    assert.deepEqual(c.args.slice(from + 1, to), disallowedFor(stage), stage);
    assert.ok(c.args.indexOf('--allowedTools') < from, 'allowed list comes first');
  });
});

test('makeRunner adds one --add-dir per directory', async () => {
  const { spawn, calls } = fakeSpawn();
  const run = makeRunner({ spawn, lookup: () => 'claude' });
  await run({ stage: 'implement', prompt: 'p', addDirs: ['D:/a b', 'D:/c'], budgetUsd: 5, timeoutMs: 1000 });
  const args = calls[0]!.args;
  assert.deepEqual(args.slice(-4), ['--add-dir', 'D:/a b', '--add-dir', 'D:/c']);
  assert.deepEqual(args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--disallowedTools')), toolsFor('implement'));
});

test('a non-zero exit is a failed result that keeps its output, and a spawn that throws is a failed result too', async () => {
  const { spawn } = fakeSpawn({ exitCode: 2, stdout: 'partial\n' });
  const r1 = await makeRunner({ spawn, lookup: () => 'claude' })({ stage: 'pick', prompt: 'p', budgetUsd: 1, timeoutMs: 1000 });
  assert.deepEqual(r1, { ok: false, text: 'partial', exitCode: 2 });

  const boom: SpawnLike = async () => { throw new Error('spawn exploded'); };
  const r2 = await makeRunner({ spawn: boom, lookup: () => 'claude' })({ stage: 'pick', prompt: 'p', budgetUsd: 1, timeoutMs: 1000 });
  assert.deepEqual(r2, { ok: false, text: '', exitCode: 127, stderr: 'spawn exploded' });
});

test('a failing run keeps its reason: the spawn\'s stderr reaches the result, trimmed and capped', async () => {
  const input = { stage: 'pick', prompt: 'p', budgetUsd: 1, timeoutMs: 1000 } as const;
  const { spawn } = fakeSpawn({ exitCode: 1, stdout: '', stderr: '\n  Error: Not logged in. Run /login  \n' });
  assert.deepEqual(await makeRunner({ spawn, lookup: () => 'claude' })(input), {
    ok: false, text: '', exitCode: 1, stderr: 'Error: Not logged in. Run /login',
  });

  const { spawn: noisy } = fakeSpawn({ exitCode: 1, stderr: 'x'.repeat(5000) });
  const r = await makeRunner({ spawn: noisy, lookup: () => 'claude' })(input);
  assert.equal(r.stderr?.length, 2000);

  const { spawn: quiet } = fakeSpawn({ exitCode: 1, stderr: '  \n' });
  assert.equal('stderr' in (await makeRunner({ spawn: quiet, lookup: () => 'claude' })(input)), false, 'no empty stderr is attached');
});

test('a lookup that throws puts its message in stderr and the runner still does not reject', async () => {
  const { spawn, calls } = fakeSpawn();
  const lookup = (): string => { throw new Error('no claude anywhere'); };
  const r = await makeRunner({ spawn, lookup })({ stage: 'pick', prompt: 'p', budgetUsd: 1, timeoutMs: 1000 });
  assert.deepEqual(r, { ok: false, text: '', exitCode: 127, stderr: 'no claude anywhere' });
  assert.equal(calls.length, 0);
});

test('makeRunner looks the binary up on every call', async () => {
  const { spawn, calls } = fakeSpawn();
  let looked = 0;
  const lookup = () => `/ext/claude-${++looked}`;
  const run = makeRunner({ spawn, lookup });
  await run({ stage: 'pick', prompt: 'a', budgetUsd: 1, timeoutMs: 1000 });
  await run({ stage: 'pick', prompt: 'b', budgetUsd: 1, timeoutMs: 1000 });
  assert.equal(looked, 2);
  assert.deepEqual(calls.map((c) => c.cmd), ['/ext/claude-1', '/ext/claude-2']);
});

// ---------------------------------------------------------------- the budget

test('the budget refuses the 21st run inside an hour and allows it after the hour', () => {
  let now = new Date('2026-12-23T10:00:00Z');
  const b = new RunBudget(20, () => now);
  for (let i = 0; i < 20; i++) {
    assert.equal(b.allow(), true, `run ${i + 1}`);
    b.note();
  }
  assert.equal(b.allow(), false, 'the 21st');
  now = new Date('2026-12-23T10:59:59Z');
  assert.equal(b.allow(), false, 'still inside the hour');
  now = new Date('2026-12-23T11:00:00Z');
  assert.equal(b.allow(), true, 'the first twenty have aged out');
});

test('the budget is a rolling hour: runs leave one at a time', () => {
  let now = new Date('2026-12-23T10:00:00Z');
  const b = new RunBudget(2, () => now);
  b.note();
  now = new Date('2026-12-23T10:30:00Z');
  b.note();
  assert.equal(b.allow(), false);
  now = new Date('2026-12-23T11:00:00Z');
  assert.equal(b.allow(), true, 'only the 10:30 run is still in the window');
  b.note();
  assert.equal(b.allow(), false);
});

test('when the budget is spent the runner returns a not-run result without spawning or noting a run', async () => {
  class Counting extends RunBudget {
    notes = 0;
    override note(): void { this.notes++; super.note(); }
  }
  let now = new Date('2026-12-23T10:00:00Z');
  const budget = new Counting(1, () => now);
  const { spawn, calls } = fakeSpawn({ stdout: 'hi' });
  const run = makeRunner({ spawn, lookup: () => 'claude', budget });

  const first = await run({ stage: 'pick', prompt: 'a', budgetUsd: 1, timeoutMs: 1000 });
  assert.equal(first.ok, true);
  assert.equal(budget.notes, 1);

  const second = await run({ stage: 'pick', prompt: 'b', budgetUsd: 1, timeoutMs: 1000 });
  assert.deepEqual(second, { ok: false, text: '', exitCode: -1, notRun: true });
  assert.equal(calls.length, 1, 'no second process');
  assert.equal(budget.notes, 1, 'a refused run is not noted');

  now = new Date('2026-12-23T11:00:01Z');
  assert.equal((await run({ stage: 'pick', prompt: 'c', budgetUsd: 1, timeoutMs: 1000 })).ok, true);
  assert.equal(calls.length, 2);
});

// ---------------------------------------------------------------- the real process helper (a node child, never claude)

const node = process.execPath;

test('defaultSpawn writes the input to stdin and returns exit code, stdout and stderr', async () => {
  const script = "let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',d=>s+=d).on('end',()=>{process.stdout.write(s.toUpperCase());process.stderr.write('warn');process.exit(3)})";
  const r = await defaultSpawn(node, ['-e', script], { timeoutMs: 20_000, input: 'hello (with) *glob* chars' });
  assert.equal(r.exitCode, 3);
  assert.equal(r.stdout, 'HELLO (WITH) *GLOB* CHARS');
  assert.equal(r.stderr, 'warn');
});

test('defaultSpawn kills a process that runs past its timeout and reports exit code 124 with no text', async () => {
  const started = Date.now();
  const r = await defaultSpawn(node, ['-e', "process.stdout.write('late');setTimeout(()=>{},60000)"], { timeoutMs: 400, input: '' });
  assert.equal(r.exitCode, 124);
  assert.equal(r.stdout, '');
  assert.ok(Date.now() - started < 15_000, 'it did not wait for the 60 s sleep');
});

test('defaultSpawn still gives exit 124 promptly when the kill does not release the pipes', async () => {
  // The child starts a detached grandchild that keeps the output pipes open for 6 s and exits at once. The kill finds
  // nothing to kill, so only giving up on the timeout (not waiting for the pipes to close) ends the wait in time.
  const grandchild = "setTimeout(()=>{},6000)";
  const script = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{detached:true,stdio:'inherit',windowsHide:true}).unref()`;
  const started = Date.now();
  const r = await defaultSpawn(node, ['-e', script], { timeoutMs: 300, input: '' });
  const took = Date.now() - started;
  assert.equal(r.exitCode, 124);
  assert.equal(r.stdout, '');
  assert.ok(took < 3000, `took ${took} ms, it waited for the pipes`);
});

test('defaultSpawn turns a command that cannot start into a failed result instead of throwing', async () => {
  const r = await defaultSpawn('definitely-not-a-real-command-xyz', ['-p'], { timeoutMs: 20_000, input: 'x' });
  assert.notEqual(r.exitCode, 0);
  assert.equal(r.stdout.trim(), '');
});
