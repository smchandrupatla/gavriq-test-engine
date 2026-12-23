import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as repos from '../apps/jira-worker/src/repos.js';
import {
  createWorktree,
  defaultExec,
  linkDirectory,
  mergerFresh,
  onMain,
  openPr,
  prState,
  removeNodeModulesLink,
  removeWorktree,
  sanitizeSlug,
  type Exec,
  type RepoPaths,
} from '../apps/jira-worker/src/repos.js';

// Nothing here runs real git, gh or the network: every test hands the code a recording fake `Exec`. The only real
// file-system work is under os.tmpdir() (the node_modules link and the log's modified time), and one test runs `node`
// itself to check the default Exec reports exit codes the way `onMain` relies on.

interface Call {
  cmd: string;
  args: string[];
  cwd: string;
}
type Rule = [match: RegExp, reply: string | ((c: Call) => string)];

/** An Exec that records every command and answers from the first rule that matches `cmd args...`; unmatched commands print nothing. */
function fake(rules: Rule[] = []): { exec: Exec; calls: Call[] } {
  const calls: Call[] = [];
  const exec: Exec = (cmd, args, cwd) => {
    const call: Call = { cmd, args: [...args], cwd };
    calls.push(call);
    const line = lineOf(call);
    for (const [re, reply] of rules) if (re.test(line)) return typeof reply === 'function' ? reply(call) : reply;
    return '';
  };
  return { exec, calls };
}

const lineOf = (c: Call): string => `${c.cmd} ${c.args.join(' ')}`;
const at = <T>(items: T[], i: number): T => {
  const v = items[i];
  if (v === undefined) throw new Error(`no item at ${i} of ${items.length}`);
  return v;
};
const indexOfCall = (calls: Call[], re: RegExp): number => calls.findIndex((c) => re.test(lineOf(c)));
const toPosix = (p: string): string => p.replace(/\\/g, '/');

/** A command that exits non-zero, the way execFileSync reports it. */
function exitError(status: number): Error {
  return Object.assign(new Error(`Command failed with exit code ${status}`), { status });
}
const NO_SUCH_BRANCH: Rule = [/^git rev-parse --verify/, () => { throw exitError(1); }];

// Virtual locations: the fake Exec never touches them, so they are never created.
const BASE = path.join(os.tmpdir(), 'jw-repos-fixture');
const paths: RepoPaths = {
  sandBenchReal: path.join(BASE, 'sand-bench-enterprise'),
  sandBenchClean: path.join(BASE, 'sand-bench-clean'),
  engineRoot: path.join(BASE, 'gavriq-test-engine'),
};
const SB_WT = path.join(BASE, 'sbe-wt-kan-123');
const ENG_WT = path.join(BASE, 'gte-jw-kan-123');
const noLink = (): void => {};

function inTempDir(run: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-repos-'));
  try {
    run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// createWorktree
// ---------------------------------------------------------------------------

test('a Sand Bench worktree is created off origin/main on a fix/kan branch', () => {
  const { exec, calls } = fake([NO_SUCH_BRANCH]);
  const made = createWorktree(paths, 'sand-bench', 'KAN-123', 'Fix login', exec, noLink);
  assert.deepEqual(made, { path: SB_WT, branch: 'fix/kan-123-fix-login' });
  const fetch = indexOfCall(calls, /^git fetch origin main$/);
  const add = indexOfCall(calls, /^git worktree add /);
  assert.ok(fetch >= 0 && add > fetch, 'fetch origin main runs before the worktree is added');
  assert.deepEqual(at(calls, add).args, ['worktree', 'add', '-b', 'fix/kan-123-fix-login', SB_WT, 'origin/main']);
  for (const c of calls) assert.equal(c.cwd, paths.sandBenchReal, `${lineOf(c)} runs in the real checkout's repository, never in a working tree`);
});

test('an engine worktree is created beside the engine repository on a claude/jira branch', () => {
  const { exec, calls } = fake([NO_SUCH_BRANCH]);
  let linked = 0;
  const made = createWorktree(paths, 'engine', 'KAN-123', 'Fix login', exec, () => { linked += 1; });
  assert.deepEqual(made, { path: ENG_WT, branch: 'claude/jira-kan-123-fix-login' });
  const add = at(calls, indexOfCall(calls, /^git worktree add /));
  assert.deepEqual(add.args, ['worktree', 'add', '-b', 'claude/jira-kan-123-fix-login', ENG_WT, 'origin/main']);
  for (const c of calls) assert.equal(c.cwd, paths.engineRoot);
  assert.equal(linked, 0, 'only Sand Bench worktrees get a node_modules link');
});

test('the slug is sanitised: spaces, punctuation, case, length and empty', () => {
  assert.equal(sanitizeSlug('Fix the login   page!'), 'fix-the-login-page');
  assert.equal(sanitizeSlug('--Hello__World--'), 'hello-world');
  assert.equal(sanitizeSlug('Ünïcode & symbols'), 'n-code-symbols');
  assert.equal(sanitizeSlug('a/b\\c..d'), 'a-b-c-d');
  assert.equal(sanitizeSlug('a'.repeat(30) + ' ' + 'b'.repeat(30)), 'a'.repeat(30) + '-' + 'b'.repeat(9));
  assert.equal(sanitizeSlug('a'.repeat(39) + ' bbb').length, 39, 'a cut that ends on a dash is trimmed again');
  assert.equal(sanitizeSlug('a'.repeat(100)), 'a'.repeat(40));
  for (const empty of ['', '   ', '!!!', '日本語', '---']) assert.equal(sanitizeSlug(empty), 'change');

  const { exec, calls } = fake([NO_SUCH_BRANCH]);
  const made = createWorktree(paths, 'sand-bench', 'KAN-5', '../../Evil; rm -rf /', exec, noLink);
  assert.equal(made.branch, 'fix/kan-5-evil-rm-rf');
  assert.equal(made.path, path.join(BASE, 'sbe-wt-kan-5'));
  assert.ok(calls.length > 0);
});

test('a key that is not a Jira key throws before any command runs', () => {
  for (const bad of ['', 'kan-1', 'KAN-', 'KAN', '123', 'KAN-12 x', 'KAN-1\n', '../KAN-1', 'KAN-1/../x', 'K AN-1', '-KAN-1']) {
    const { exec, calls } = fake();
    assert.throws(() => createWorktree(paths, 'sand-bench', bad, 'x', exec, noLink), /Jira key/, JSON.stringify(bad));
    assert.throws(() => createWorktree(paths, 'engine', bad, 'x', exec, noLink), /Jira key/, JSON.stringify(bad));
    assert.equal(calls.length, 0, `no command for ${JSON.stringify(bad)}`);
  }
});

test('creating a worktree inside the real Sand Bench checkout throws', () => {
  // The engine repository sits inside the real checkout, so the engine worktree would land inside it.
  const nested: RepoPaths = { ...paths, engineRoot: path.join(paths.sandBenchReal, 'engine') };
  const one = fake();
  assert.throws(() => createWorktree(nested, 'engine', 'KAN-1', 'x', one.exec, noLink), /real Sand Bench checkout/);
  assert.equal(one.calls.length, 0, 'nothing ran, not even a read');

  // The clean checkout is exactly where the Sand Bench worktree would go.
  const clash: RepoPaths = { ...paths, sandBenchClean: path.join(BASE, 'sbe-wt-kan-9') };
  const two = fake();
  assert.throws(() => createWorktree(clash, 'sand-bench', 'KAN-9', 'x', two.exec, noLink), /clean Sand Bench checkout/);
  assert.equal(two.calls.length, 0);

  // The real checkout is the parent of itself on a drive root.
  const root: RepoPaths = { ...paths, sandBenchReal: path.parse(BASE).root };
  const three = fake();
  assert.throws(() => createWorktree(root, 'sand-bench', 'KAN-1', 'x', three.exec, noLink), /real Sand Bench checkout/);
  assert.equal(three.calls.length, 0);
});

test('the inside check compares whole path segments and ignores case on Windows', (t) => {
  // A sibling whose name only starts like the real checkout is not inside it.
  const sibling: RepoPaths = { ...paths, sandBenchReal: path.join(BASE, 'sbe') };
  const ok = fake([NO_SUCH_BRANCH]);
  assert.equal(createWorktree(sibling, 'sand-bench', 'KAN-1', 'x', ok.exec, noLink).path, path.join(BASE, 'sbe-wt-kan-1'));

  if (process.platform !== 'win32') {
    t.diagnostic('the case-insensitive part only applies on Windows');
    return;
  }
  const shouty: RepoPaths = { ...paths, engineRoot: path.join(paths.sandBenchReal.toUpperCase(), 'ENGINE') };
  const bad = fake();
  assert.throws(() => createWorktree(shouty, 'engine', 'KAN-1', 'x', bad.exec, noLink), /real Sand Bench checkout/);
  assert.equal(bad.calls.length, 0);
});

test('an already registered worktree on the branch is reused and nothing is added', () => {
  const porcelain = [
    `worktree ${toPosix(paths.engineRoot)}`,
    'HEAD 1111111111111111111111111111111111111111',
    'branch refs/heads/main',
    '',
    `worktree ${toPosix(ENG_WT)}`,
    'HEAD 2222222222222222222222222222222222222222',
    'branch refs/heads/claude/jira-kan-123-fix-login',
    '',
  ].join('\n');
  const { exec, calls } = fake([[/^git worktree list --porcelain$/, porcelain]]);
  const made = createWorktree(paths, 'engine', 'KAN-123', 'Fix login', exec, noLink);
  assert.deepEqual(made, { path: ENG_WT, branch: 'claude/jira-kan-123-fix-login' });
  assert.equal(indexOfCall(calls, /worktree add/), -1, 'no git worktree add');
  assert.equal(indexOfCall(calls, /worktree prune/), -1);
  assert.deepEqual(calls.map(lineOf), ['git worktree list --porcelain']);
});

test('a registered worktree on another branch is an error, not a second worktree', () => {
  const porcelain = [`worktree ${toPosix(SB_WT)}`, 'HEAD 3333333333333333333333333333333333333333', 'branch refs/heads/fix/kan-123-other', ''].join('\n');
  const { exec, calls } = fake([[/^git worktree list --porcelain$/, porcelain]]);
  assert.throws(() => createWorktree(paths, 'sand-bench', 'KAN-123', 'Fix login', exec, noLink), /already a worktree.*fix\/kan-123-other/);
  assert.equal(indexOfCall(calls, /worktree add/), -1);
});

test('a worktree whose folder is gone (prunable) is pruned and added again', () => {
  const porcelain = [
    `worktree ${toPosix(SB_WT)}`,
    'HEAD 4444444444444444444444444444444444444444',
    'branch refs/heads/fix/kan-123-fix-login',
    'prunable gitdir file points to non-existent location',
    '',
  ].join('\n');
  const { exec, calls } = fake([[/^git worktree list --porcelain$/, porcelain], [/^git rev-parse --verify/, '4444444444444444444444444444444444444444\n']]);
  const made = createWorktree(paths, 'sand-bench', 'KAN-123', 'Fix login', exec, noLink);
  assert.deepEqual(made, { path: SB_WT, branch: 'fix/kan-123-fix-login' });
  const prune = indexOfCall(calls, /^git worktree prune$/);
  const add = indexOfCall(calls, /^git worktree add /);
  assert.ok(prune >= 0 && add > prune, 'prune runs before add');
});

test('a branch that already exists is added without -b', () => {
  const { exec, calls } = fake([[/^git rev-parse --verify --quiet refs\/heads\//, '5555555555555555555555555555555555555555\n']]);
  const made = createWorktree(paths, 'sand-bench', 'KAN-123', 'Fix login', exec, noLink);
  assert.deepEqual(made, { path: SB_WT, branch: 'fix/kan-123-fix-login' });
  const check = indexOfCall(calls, /^git rev-parse --verify --quiet refs\/heads\/fix\/kan-123-fix-login$/);
  const prune = indexOfCall(calls, /^git worktree prune$/);
  const add = at(calls, indexOfCall(calls, /^git worktree add /));
  assert.ok(prune >= 0 && check > prune, 'stale registrations are pruned before the branch is looked up');
  assert.deepEqual(add.args, ['worktree', 'add', SB_WT, 'fix/kan-123-fix-login']);
  assert.ok(!add.args.includes('-b'));
});

test('a failure other than "no such branch" from rev-parse is not hidden', () => {
  const { exec, calls } = fake([[/^git rev-parse --verify/, () => { throw exitError(128); }]]);
  assert.throws(() => createWorktree(paths, 'sand-bench', 'KAN-123', 'Fix login', exec, noLink), /exit code 128/);
  assert.equal(indexOfCall(calls, /worktree add/), -1);
});

test('a Sand Bench worktree gets a node_modules link to the real checkout, only when needed', () => {
  inTempDir((dir) => {
    const real = path.join(dir, 'sand-bench-enterprise');
    const p: RepoPaths = { sandBenchReal: real, sandBenchClean: path.join(dir, 'clean'), engineRoot: path.join(dir, 'engine') };
    const wt = path.join(dir, 'sbe-wt-kan-7');
    const links: Array<[string, string]> = [];
    const link = (target: string, linkPath: string): void => { links.push([target, linkPath]); };

    // The real checkout has no node_modules: nothing to link to.
    fs.mkdirSync(real, { recursive: true });
    createWorktree(p, 'sand-bench', 'KAN-7', 'x', fake([NO_SUCH_BRANCH]).exec, link);
    assert.deepEqual(links, []);

    // It has one: link it.
    fs.mkdirSync(path.join(real, 'node_modules'));
    createWorktree(p, 'sand-bench', 'KAN-7', 'x', fake([NO_SUCH_BRANCH]).exec, link);
    assert.deepEqual(links, [[path.join(real, 'node_modules'), path.join(wt, 'node_modules')]]);

    // The worktree already has a node_modules: leave it alone.
    links.length = 0;
    fs.mkdirSync(path.join(wt, 'node_modules'), { recursive: true });
    createWorktree(p, 'sand-bench', 'KAN-7', 'x', fake([NO_SUCH_BRANCH]).exec, link);
    assert.deepEqual(links, []);

    // A reused worktree gets its link too (a crash between "add" and "link" must heal), once it is missing.
    fs.rmSync(path.join(wt, 'node_modules'), { recursive: true });
    const porcelain = [`worktree ${toPosix(wt)}`, 'HEAD 6666666666666666666666666666666666666666', 'branch refs/heads/fix/kan-7-x', ''].join('\n');
    const reuse = fake([[/^git worktree list --porcelain$/, porcelain]]);
    createWorktree(p, 'sand-bench', 'KAN-7', 'x', reuse.exec, link);
    assert.equal(indexOfCall(reuse.calls, /worktree add/), -1);
    assert.deepEqual(links, [[path.join(real, 'node_modules'), path.join(wt, 'node_modules')]]);
  });
});

// ---------------------------------------------------------------------------
// removeWorktree and the node_modules link
// ---------------------------------------------------------------------------

test('removing the node_modules link leaves the real node_modules untouched (real file system)', () => {
  inTempDir((dir) => {
    const real = path.join(dir, 'real');
    const wt = path.join(dir, 'wt');
    fs.mkdirSync(path.join(real, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(real, 'node_modules', 'x.txt'), 'keep me');
    fs.mkdirSync(wt);
    const link = path.join(wt, 'node_modules');
    linkDirectory(path.join(real, 'node_modules'), link);
    try {
      assert.ok(fs.lstatSync(link).isSymbolicLink(), 'the link exists and is a link');
      assert.equal(fs.readFileSync(path.join(link, 'x.txt'), 'utf8'), 'keep me', 'it points at the real folder');

      assert.equal(removeNodeModulesLink(wt), true);

      assert.throws(() => fs.lstatSync(link), /ENOENT/, 'the link is gone');
      assert.equal(fs.readFileSync(path.join(real, 'node_modules', 'x.txt'), 'utf8'), 'keep me', 'the real node_modules and its file survive');
      assert.equal(removeNodeModulesLink(wt), false, 'nothing left to remove');
    } finally {
      removeNodeModulesLink(wt);
    }
  });
});

test('a real node_modules folder inside a worktree is not touched by the link helper', () => {
  inTempDir((dir) => {
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.writeFileSync(path.join(dir, 'node_modules', 'y.txt'), 'mine');
    assert.equal(removeNodeModulesLink(dir), false);
    assert.equal(fs.readFileSync(path.join(dir, 'node_modules', 'y.txt'), 'utf8'), 'mine');
    assert.equal(removeNodeModulesLink(path.join(dir, 'no-such-worktree')), false);
  });
});

test('removeWorktree removes the link first and then the Sand Bench worktree from the real repository', () => {
  inTempDir((dir) => {
    const real = path.join(dir, 'sand-bench-enterprise');
    const p: RepoPaths = { sandBenchReal: real, sandBenchClean: path.join(dir, 'clean'), engineRoot: path.join(dir, 'engine') };
    const wt = path.join(dir, 'sbe-wt-kan-8');
    fs.mkdirSync(path.join(real, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(real, 'node_modules', 'x.txt'), 'keep me');
    fs.mkdirSync(wt);
    linkDirectory(path.join(real, 'node_modules'), path.join(wt, 'node_modules'));
    try {
      let linkGoneWhenGitRan: boolean | undefined;
      const { exec, calls } = fake([[/^git worktree remove /, () => {
        linkGoneWhenGitRan = !fs.existsSync(path.join(wt, 'node_modules')) && fs.existsSync(path.join(real, 'node_modules', 'x.txt'));
        return '';
      }]]);
      removeWorktree(p, wt, exec);
      assert.equal(linkGoneWhenGitRan, true, 'by the time git runs, the link is gone and the real files are intact');
      assert.deepEqual(calls.map((c) => [lineOf(c), c.cwd]), [[`git worktree remove --force ${wt}`, real]]);
      assert.ok(fs.existsSync(path.join(real, 'node_modules', 'x.txt')));
    } finally {
      removeNodeModulesLink(wt);
    }
  });
});

test('removeWorktree removes an engine worktree from the engine repository', () => {
  const { exec, calls } = fake();
  removeWorktree(paths, ENG_WT, exec);
  assert.deepEqual(calls.map((c) => [lineOf(c), c.cwd]), [[`git worktree remove --force ${ENG_WT}`, paths.engineRoot]]);
});

test('removeWorktree refuses any path this app did not make', () => {
  const refused: string[] = [
    path.join(BASE, 'somewhere-else'),
    path.join(BASE, 'sbe-wt'), // prefix without the trailing dash
    path.join(BASE, 'my-sbe-wt-kan-1'),
    paths.sandBenchReal,
    path.join(paths.sandBenchReal, 'sbe-wt-kan-1'), // named right but inside the real checkout
    path.join(paths.sandBenchReal, 'src'),
    paths.sandBenchClean,
    path.join(paths.sandBenchClean, 'gte-jw-kan-1'),
    paths.engineRoot,
    path.join(paths.engineRoot, 'apps'),
    path.parse(BASE).root,
    path.join(BASE, 'sbe-wt-kan-1', '..', '..'),
  ];
  for (const bad of refused) {
    const { exec, calls } = fake();
    assert.throws(() => removeWorktree(paths, bad, exec), /refus|only removes|inside/i, bad);
    assert.equal(calls.length, 0, `no command for ${bad}`);
  }
});

// ---------------------------------------------------------------------------
// openPr
// ---------------------------------------------------------------------------

const PR_URL = 'https://github.com/gavriq/sand-bench-enterprise/pull/412';
const PR = { title: 'KAN-123: let editors export the report', body: 'Fixes KAN-123.\n\nEditors can now export.', branch: 'fix/kan-123-export', repo: 'sand-bench' as const };
const CWD = path.join(BASE, 'sbe-wt-kan-123');
const createReply: Rule = [/^gh pr create /, `Creating pull request for fix/kan-123-export into main in gavriq/sand-bench-enterprise\n\n${PR_URL}\n`];
const noExistingPr: Rule = [/^gh pr list /, '[]'];

test('openPr puts the Jira key in the title and the body', () => {
  const { exec, calls } = fake([noExistingPr, createReply]);
  const pr = openPr(CWD, PR, exec);
  assert.deepEqual(pr, { repo: 'sand-bench', number: 412, url: PR_URL, merged: false });
  const create = at(calls, indexOfCall(calls, /^gh pr create /));
  assert.equal(create.cwd, CWD);
  assert.deepEqual(create.args, ['pr', 'create', '--base', 'main', '--head', PR.branch, '--title', PR.title, '--body', PR.body]);
  assert.match(PR.title, /\bKAN-123\b/);
  assert.match(PR.body, /\bKAN-123\b/);
});

test('openPr throws, and runs nothing, when the title or the body has no Jira key', () => {
  const cases: Array<[string, Partial<typeof PR>]> = [
    ['title without a key', { title: 'let editors export the report' }],
    ['body without a key', { body: 'Editors can now export.' }],
    ['a lower-case key is not a key', { title: 'kan-123: export' }],
    ['a key glued to letters is not a key', { body: 'see XKAN-123x' }],
    ['empty body', { body: '' }],
  ];
  for (const [label, over] of cases) {
    const { exec, calls } = fake([noExistingPr, createReply]);
    assert.throws(() => openPr(CWD, { ...PR, ...over }, exec), /Jira key/, label);
    assert.equal(calls.length, 0, label);
  }
});

test('openPr pushes the branch, never forces, and pushes before it creates', () => {
  const { exec, calls } = fake([noExistingPr, createReply]);
  openPr(CWD, PR, exec);
  const push = indexOfCall(calls, /^git push /);
  const list = indexOfCall(calls, /^gh pr list /);
  const create = indexOfCall(calls, /^gh pr create /);
  assert.ok(push >= 0 && list >= 0 && create >= 0);
  assert.ok(push < create && list < create, 'push and the existing-PR check both come before create');
  assert.deepEqual(at(calls, push).args, ['push', '-u', 'origin', PR.branch]);
  assert.equal(at(calls, push).cwd, CWD);
  for (const c of calls) {
    for (const a of c.args) {
      assert.ok(!/^(--force|-f|--force-with-lease|--force-if-includes|--admin)$/.test(a) && !a.startsWith('+'), `${lineOf(c)} has no force or refspec-force argument`);
    }
  }
});

test('openPr asks for every PR on the branch, and reuses an open or merged one instead of creating a second', () => {
  const open = fake([[/^gh pr list /, JSON.stringify([{ number: 7, url: 'https://github.com/gavriq/sand-bench-enterprise/pull/7', state: 'OPEN' }])], createReply]);
  assert.deepEqual(openPr(CWD, PR, open.exec), { repo: 'sand-bench', number: 7, url: 'https://github.com/gavriq/sand-bench-enterprise/pull/7', merged: false });
  assert.equal(indexOfCall(open.calls, /^gh pr create /), -1, 'no second PR');
  assert.deepEqual(at(open.calls, indexOfCall(open.calls, /^gh pr list /)).args, ['pr', 'list', '--head', PR.branch, '--state', 'all', '--json', 'number,url,state']);

  const merged = fake([[/^gh pr list /, JSON.stringify([{ number: 9, url: 'https://github.com/gavriq/sand-bench-enterprise/pull/9', state: 'MERGED' }])], createReply]);
  assert.deepEqual(openPr(CWD, { ...PR, repo: 'engine' }, merged.exec), { repo: 'engine', number: 9, url: 'https://github.com/gavriq/sand-bench-enterprise/pull/9', merged: true });
  assert.equal(indexOfCall(merged.calls, /^gh pr create /), -1);

  // An open PR wins over an older merged one; a closed one is not reused.
  const both = fake([[/^gh pr list /, JSON.stringify([
    { number: 3, url: 'https://github.com/gavriq/sand-bench-enterprise/pull/3', state: 'MERGED' },
    { number: 4, url: 'https://github.com/gavriq/sand-bench-enterprise/pull/4', state: 'OPEN' },
  ])]]);
  assert.equal(openPr(CWD, PR, both.exec).number, 4);

  const closed = fake([[/^gh pr list /, JSON.stringify([{ number: 5, url: 'https://github.com/gavriq/sand-bench-enterprise/pull/5', state: 'CLOSED' }])], createReply]);
  assert.equal(openPr(CWD, PR, closed.exec).number, 412, 'a closed PR is not reused, a new one is created');
  assert.ok(indexOfCall(closed.calls, /^gh pr create /) >= 0);
});

test('openPr takes the PR number from the URL gh prints, last non-empty line', () => {
  const noisy = fake([noExistingPr, [/^gh pr create /, 'Warning: 1 uncommitted change\nhttps://github.com/gavriq/gavriq-test-engine/pull/55\n\n\n']]);
  assert.deepEqual(openPr(CWD, { ...PR, repo: 'engine' }, noisy.exec), { repo: 'engine', number: 55, url: 'https://github.com/gavriq/gavriq-test-engine/pull/55', merged: false });

  for (const out of ['', '\n\n', 'https://github.com/gavriq/x/issues/12', 'https://github.com/gavriq/x/pull/', 'pull/12 created', 'https://github.com/gavriq/x/pull/12/files']) {
    const bad = fake([noExistingPr, [/^gh pr create /, out]]);
    assert.throws(() => openPr(CWD, PR, bad.exec), /pull request|\/pull\//i, JSON.stringify(out));
  }
});

test('openPr rejects a branch that git or gh could read as an option or a forced refspec', () => {
  for (const branch of ['', '-x', '--force', '+fix/kan-1-x', 'a b', 'fix/kan-1:main', 'fix/..x\n']) {
    const { exec, calls } = fake([noExistingPr, createReply]);
    assert.throws(() => openPr(CWD, { ...PR, branch }, exec), /branch/i, JSON.stringify(branch));
    assert.equal(calls.length, 0);
  }
});

test('openPr does not hide a malformed PR list', () => {
  const bad = fake([[/^gh pr list /, 'not json']]);
  assert.throws(() => openPr(CWD, PR, bad.exec));
  assert.equal(indexOfCall(bad.calls, /^gh pr create /), -1, 'never creates when it could not tell whether one exists');
});

// ---------------------------------------------------------------------------
// prState, onMain, mergerFresh
// ---------------------------------------------------------------------------

const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

test('prState reports merged with the merge commit', () => {
  const { exec, calls } = fake([[/^gh pr view /, JSON.stringify({ state: 'MERGED', mergeCommit: { oid: SHA } })]]);
  assert.deepEqual(prState(PR_URL, exec), { state: 'merged', mergeCommit: SHA });
  assert.deepEqual(calls.map((c) => [c.cmd, c.args]), [['gh', ['pr', 'view', PR_URL, '--json', 'state,mergeCommit']]]);
  assert.equal(at(calls, 0).cwd, process.cwd());
});

test('prState reports open and closed, with no merge commit', () => {
  const open = fake([[/^gh pr view /, JSON.stringify({ state: 'OPEN', mergeCommit: null })]]);
  assert.deepEqual(prState(PR_URL, open.exec), { state: 'open' });
  const closed = fake([[/^gh pr view /, JSON.stringify({ state: 'CLOSED' })]]);
  assert.deepEqual(prState(PR_URL, closed.exec), { state: 'closed' });
});

test('prState throws on output it cannot read or a state it does not know', () => {
  for (const out of ['', 'not json', 'null', '[]', '{"state":"DRAFT"}', '{"state":7}', '{}']) {
    const { exec } = fake([[/^gh pr view /, out]]);
    assert.throws(() => prState(PR_URL, exec), /pull request|state/i, JSON.stringify(out));
  }
  const { exec, calls } = fake();
  assert.throws(() => prState('--repo=evil/x', exec), /url/i);
  assert.equal(calls.length, 0, 'a value that looks like an option never reaches gh');
});

test('onMain is true when the commit is on origin/main and false when it is not', () => {
  const yes = fake();
  assert.equal(onMain(CWD, SHA, yes.exec), true);
  assert.deepEqual(yes.calls.map((c) => [lineOf(c), c.cwd]), [
    ['git fetch origin main', CWD],
    [`git merge-base --is-ancestor ${SHA} origin/main`, CWD],
  ]);

  const no = fake([[/^git merge-base /, () => { throw exitError(1); }]]);
  assert.equal(onMain(CWD, SHA, no.exec), false);
});

test('onMain rethrows any other failure, from the fetch or from merge-base', () => {
  const bad = fake([[/^git merge-base /, () => { throw exitError(128); }]]);
  assert.throws(() => onMain(CWD, SHA, bad.exec), /exit code 128/);
  const noNetwork = fake([[/^git fetch /, () => { throw exitError(1); }]]);
  assert.throws(() => onMain(CWD, SHA, noNetwork.exec), /exit code 1/, 'a failed fetch is an error, never "not on main"');
  assert.equal(indexOfCall(noNetwork.calls, /merge-base/), -1);
  const missing = fake([[/^git merge-base /, () => { throw Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }); }]]);
  assert.throws(() => onMain(CWD, SHA, missing.exec), /ENOENT/);
});

test('onMain refuses anything that is not a commit id, without running a command', () => {
  for (const bad of ['', 'HEAD', 'main', '--upload-pack=x', '-1234567', 'abc12', 'g'.repeat(7), 'a'.repeat(41), `${SHA} `, 'abc1234; rm', 'origin/main']) {
    const { exec, calls } = fake();
    assert.equal(onMain(CWD, bad, exec), false, JSON.stringify(bad));
    assert.equal(calls.length, 0, JSON.stringify(bad));
  }
  for (const good of ['abc1234', SHA, SHA.toUpperCase()]) {
    const { exec, calls } = fake();
    assert.equal(onMain(CWD, good, exec), true);
    assert.equal(calls.length, 2);
  }
});

test('the default Exec returns stdout and reports a non-zero exit as an error with its status', () => {
  const node = process.execPath;
  assert.equal(defaultExec(node, ['-e', 'process.stdout.write("hello")'], os.tmpdir()), 'hello');
  assert.equal(defaultExec(node, ['-e', 'process.stdout.write(process.cwd())'], os.tmpdir()).toLowerCase(), fs.realpathSync.native(os.tmpdir()).toLowerCase());
  assert.throws(() => defaultExec(node, ['-e', 'process.exit(1)'], os.tmpdir()), (e: unknown) => (e as { status?: number }).status === 1);
});

test('mergerFresh is false for a log older than the limit', () => {
  inTempDir((dir) => {
    const log = path.join(dir, 'poll.log');
    fs.writeFileSync(log, 'polled\n');
    const now = new Date('2026-12-23T12:00:00.000Z');
    const setAge = (minutes: number): void => {
      const t = new Date(now.getTime() - minutes * 60_000);
      fs.utimesSync(log, t, t);
    };
    setAge(30);
    assert.equal(mergerFresh(log, 10, now), false);
    setAge(10.5);
    assert.equal(mergerFresh(log, 10, now), false);
  });
});

test('mergerFresh is true for a recent log, one just inside the limit, and one stamped slightly in the future', () => {
  inTempDir((dir) => {
    const log = path.join(dir, 'poll.log');
    fs.writeFileSync(log, 'polled\n');
    const now = new Date('2026-12-23T12:00:00.000Z');
    const setAge = (minutes: number): void => {
      const t = new Date(now.getTime() - minutes * 60_000);
      fs.utimesSync(log, t, t);
    };
    setAge(5);
    assert.equal(mergerFresh(log, 10, now), true);
    setAge(9.9); // just inside the limit (an exact 10 would depend on how the file system rounds the stamp)
    assert.equal(mergerFresh(log, 10, now), true);
    setAge(-1);
    assert.equal(mergerFresh(log, 10, now), true);
  });
});

test('mergerFresh is false when the log is missing', () => {
  inTempDir((dir) => {
    assert.equal(mergerFresh(path.join(dir, 'no-such.log'), 10, new Date()), false);
  });
});

// ---------------------------------------------------------------------------
// Merge policy
// ---------------------------------------------------------------------------

/** Runs every exported function that runs commands, with one recording Exec, and returns what it ran. */
function runEverything(): Call[] {
  const porcelain = [`worktree ${toPosix(ENG_WT)}`, 'HEAD 7777777777777777777777777777777777777777', 'branch refs/heads/claude/jira-kan-123-fix-login', ''].join('\n');
  let registered = false;
  const { exec, calls } = fake([
    [/^git worktree list --porcelain$/, () => (registered ? porcelain : '')],
    [/^git rev-parse --verify --quiet refs\/heads\/fix\/kan-124/, '8888888888888888888888888888888888888888\n'],
    NO_SUCH_BRANCH,
    [/^gh pr list --head fix\/kan-125/, JSON.stringify([{ number: 7, url: 'https://github.com/gavriq/sand-bench-enterprise/pull/7', state: 'OPEN' }])],
    noExistingPr,
    createReply,
    [/^gh pr view /, JSON.stringify({ state: 'MERGED', mergeCommit: { oid: SHA } })],
  ]);
  createWorktree(paths, 'sand-bench', 'KAN-123', 'Fix login', exec, noLink);
  createWorktree(paths, 'sand-bench', 'KAN-124', 'Existing branch', exec, noLink);
  createWorktree(paths, 'engine', 'KAN-123', 'Fix login', exec, noLink);
  registered = true;
  createWorktree(paths, 'engine', 'KAN-123', 'Fix login', exec, noLink);
  removeWorktree(paths, SB_WT, exec);
  removeWorktree(paths, ENG_WT, exec);
  openPr(CWD, PR, exec);
  openPr(CWD, { ...PR, branch: 'fix/kan-125-already-open' }, exec);
  prState(PR_URL, exec);
  onMain(CWD, SHA, exec);
  return calls;
}

test('nothing in repos.ts ever runs gh pr merge', () => {
  const calls = runEverything();
  assert.ok(calls.length > 20, 'the policy run exercised every function');
  for (const c of calls) {
    assert.ok(!(c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'merge'), `gh pr merge in ${lineOf(c)}`);
    assert.ok(!c.args.includes('merge') || c.args[0] === 'merge-base', `no merge command: ${lineOf(c)}`);
    assert.ok(!(c.cmd === 'gh' && c.args[0] === 'api'), `no raw GitHub API call: ${lineOf(c)}`);
  }
  // The header comment names the forbidden flags; only the code below it is scanned.
  const code = fs
    .readFileSync(new URL('../apps/jira-worker/src/repos.ts', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join('\n');
  assert.doesNotMatch(code, /['"`]pr['"`]\s*,\s*['"`]merge['"`]/, 'the source never builds a gh pr merge call');
  assert.doesNotMatch(code, /--auto|--squash|--rebase|--admin|--force-with-lease/, 'no merge or admin flags anywhere in the code');
});

test('no command carries a force, admin or forced-refspec argument, apart from git worktree remove --force', () => {
  const calls = runEverything();
  const forbidden = new Set(['--admin', '--force', '-f', '--force-with-lease', '--force-if-includes', '--no-verify']);
  for (const c of calls) {
    const isWorktreeRemove = c.cmd === 'git' && c.args[0] === 'worktree' && c.args[1] === 'remove';
    for (const a of c.args) {
      if (isWorktreeRemove && a === '--force') continue; // deletes this app's own worktree folder; it cannot touch a remote
      assert.ok(!forbidden.has(a), `${a} in ${lineOf(c)}`);
      assert.ok(!a.startsWith('+'), `forced refspec ${a} in ${lineOf(c)}`);
    }
  }
  const pushes = calls.filter((c) => c.cmd === 'git' && c.args[0] === 'push');
  assert.ok(pushes.length >= 2);
  for (const c of pushes) assert.deepEqual(c.args.slice(0, 3), ['push', '-u', 'origin'], 'a push is always a plain upstream push of one branch');
  assert.equal(calls.filter((c) => c.args.includes('--force')).length, 2, '--force appears only on the two worktree removals');
});

test('in the real Sand Bench checkout only fetch, rev-parse and worktree list, prune, add and remove are run', () => {
  const calls = runEverything();
  const inside = calls.filter((c) => c.cwd === paths.sandBenchReal);
  assert.ok(inside.length > 0, 'the run did use the real checkout for worktree commands');
  const used = new Set(inside.map((c) => (c.cmd === 'git' ? (c.args[0] === 'worktree' ? `git worktree ${c.args[1]}` : `git ${c.args[0]}`) : c.cmd)));
  const allowed = new Set(['git fetch', 'git rev-parse', 'git worktree list', 'git worktree prune', 'git worktree add', 'git worktree remove']);
  for (const u of used) assert.ok(allowed.has(u), `${u} is not allowed in the real checkout`);
  for (const must of ['git fetch', 'git rev-parse', 'git worktree list', 'git worktree prune', 'git worktree add', 'git worktree remove']) {
    assert.ok(used.has(must), `${must} was exercised`);
  }
  // Nothing at all ran inside the clean checkout.
  assert.equal(calls.filter((c) => c.cwd === paths.sandBenchClean).length, 0);
  // Pushes, PR commands and merge checks run in a worktree (or the process directory), never in the real checkout.
  for (const c of calls.filter((x) => x.cmd === 'gh' || x.args[0] === 'push' || x.args[0] === 'merge-base')) {
    assert.notEqual(c.cwd, paths.sandBenchReal, lineOf(c));
  }
});

test('the exported surface is exactly the functions the policy tests cover', () => {
  const functions = Object.entries(repos).filter(([, v]) => typeof v === 'function').map(([k]) => k).sort();
  assert.deepEqual(functions, [
    'createWorktree', 'defaultExec', 'linkDirectory', 'mergerFresh', 'onMain', 'openPr', 'prState', 'removeNodeModulesLink', 'removeWorktree', 'sanitizeSlug',
  ]);
});

test('the repos.ts header states the merge policy', () => {
  const source = fs.readFileSync(new URL('../apps/jira-worker/src/repos.ts', import.meta.url), 'utf8');
  const header = source.slice(0, source.indexOf('*/') + 2);
  assert.match(header, /never merges/i);
  assert.match(header, /force/i);
  assert.match(header, /real (Sand Bench )?checkout/i);
});
