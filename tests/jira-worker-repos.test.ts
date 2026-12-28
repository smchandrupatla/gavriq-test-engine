import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as repos from '../apps/jira-worker/src/repos.js';
import {
  ENGINE_FILES_RULE,
  TYPE_CHECK,
  createWorktree,
  defaultExec,
  engineFileRefusal,
  linkDirectory,
  makeDefaultExec,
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
// file-system work is under os.tmpdir() (the node_modules link and the log's modified time), and the default-Exec tests
// run `node` itself (never git or gh) to check exit codes, the time limit and the no-prompt environment.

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

// Virtual locations: the fake Exec never touches them, so they are never created. The one exception is the engine
// checkout's node_modules folder: an engine worktree is refused without it (R78), so it is made here, empty, and removed
// again when the file's tests are over.
const BASE = path.join(os.tmpdir(), `jw-repos-fixture-${process.pid}`);
const paths: RepoPaths = {
  sandBenchReal: path.join(BASE, 'sand-bench-enterprise'),
  sandBenchClean: path.join(BASE, 'sand-bench-clean'),
  engineRoot: path.join(BASE, 'gavriq-test-engine'),
};
fs.mkdirSync(path.join(paths.engineRoot, 'node_modules'), { recursive: true });
after(() => fs.rmSync(BASE, { recursive: true, force: true }));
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
  const links: Array<[string, string]> = [];
  const made = createWorktree(paths, 'engine', 'KAN-123', 'Fix login', exec, (target, linkPath) => { links.push([target, linkPath]); });
  assert.deepEqual(made, { path: ENG_WT, branch: 'claude/jira-kan-123-fix-login' });
  const add = at(calls, indexOfCall(calls, /^git worktree add /));
  assert.deepEqual(add.args, ['worktree', 'add', '-b', 'claude/jira-kan-123-fix-login', ENG_WT, 'origin/main']);
  for (const c of calls) assert.equal(c.cwd, paths.engineRoot);
  // R78: the catalogue checks run in this worktree, so it gets the engine checkout's node_modules, as Sand Bench's gets its own.
  assert.deepEqual(links, [[path.join(paths.engineRoot, 'node_modules'), path.join(ENG_WT, 'node_modules')]]);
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

test('an engine worktree gets a node_modules link to the engine checkout, only when needed (R78)', () => {
  inTempDir((dir) => {
    const engine = path.join(dir, 'gavriq-test-engine');
    const p: RepoPaths = { sandBenchReal: path.join(dir, 'sand-bench-enterprise'), sandBenchClean: path.join(dir, 'clean'), engineRoot: engine };
    const wt = path.join(dir, 'gte-jw-kan-7');
    const links: Array<[string, string]> = [];
    const link = (target: string, linkPath: string): void => { links.push([target, linkPath]); };
    fs.mkdirSync(path.join(engine, 'node_modules'), { recursive: true });
    // The Sand Bench checkout's node_modules is never what an engine worktree is linked to.
    fs.mkdirSync(path.join(p.sandBenchReal, 'node_modules'), { recursive: true });

    const first = fake([NO_SUCH_BRANCH]);
    createWorktree(p, 'engine', 'KAN-7', 'x', first.exec, link);
    assert.deepEqual(links, [[path.join(engine, 'node_modules'), path.join(wt, 'node_modules')]]);
    assert.ok(indexOfCall(first.calls, /^git worktree add /) >= 0);

    // The worktree already has a node_modules: leave it alone.
    links.length = 0;
    fs.mkdirSync(path.join(wt, 'node_modules'), { recursive: true });
    createWorktree(p, 'engine', 'KAN-7', 'x', fake([NO_SUCH_BRANCH]).exec, link);
    assert.deepEqual(links, []);

    // A reused worktree gets its link too (a crash between "add" and "link" must heal), once it is missing.
    fs.rmSync(path.join(wt, 'node_modules'), { recursive: true });
    const porcelain = [`worktree ${toPosix(wt)}`, 'HEAD 6666666666666666666666666666666666666666', 'branch refs/heads/claude/jira-kan-7-x', ''].join('\n');
    const reuse = fake([[/^git worktree list --porcelain$/, porcelain]]);
    createWorktree(p, 'engine', 'KAN-7', 'x', reuse.exec, link);
    assert.equal(indexOfCall(reuse.calls, /worktree add/), -1);
    assert.deepEqual(links, [[path.join(engine, 'node_modules'), path.join(wt, 'node_modules')]]);
  });
});

test('an engine worktree is refused, before any command, when the engine checkout has no node_modules (R78)', () => {
  inTempDir((dir) => {
    const engine = path.join(dir, 'gavriq-test-engine');
    const p: RepoPaths = { sandBenchReal: path.join(dir, 'sand-bench-enterprise'), sandBenchClean: path.join(dir, 'clean'), engineRoot: engine };
    const wt = path.join(dir, 'gte-jw-kan-7');
    fs.mkdirSync(engine, { recursive: true });
    let linked = 0;
    const { exec, calls } = fake([NO_SUCH_BRANCH]);
    assert.throws(
      () => createWorktree(p, 'engine', 'KAN-7', 'x', exec, () => { linked += 1; }),
      (e: unknown) => {
        const text = (e as Error).message;
        assert.match(text, /node_modules/);
        assert.ok(text.includes(path.join(engine, 'node_modules')), 'the missing folder is named');
        assert.match(text, /npm ci/, 'and what to do about it');
        return true;
      },
    );
    assert.equal(calls.length, 0, 'no git command: nothing was fetched, pruned or added');
    assert.equal(linked, 0);
    assert.equal(fs.existsSync(wt), false);

    // A worktree that already has its node_modules (made earlier) is still found again: nothing needs linking.
    fs.mkdirSync(path.join(wt, 'node_modules'), { recursive: true });
    const porcelain = [`worktree ${toPosix(wt)}`, 'HEAD 6666666666666666666666666666666666666666', 'branch refs/heads/claude/jira-kan-7-x', ''].join('\n');
    const reuse = fake([[/^git worktree list --porcelain$/, porcelain]]);
    assert.deepEqual(createWorktree(p, 'engine', 'KAN-7', 'x', reuse.exec, () => { linked += 1; }), { path: wt, branch: 'claude/jira-kan-7-x' });
    assert.equal(linked, 0);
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

/** `git worktree list --porcelain` output for the given [folder, branch] entries (a missing branch is a detached HEAD). */
function listing(entries: Array<[string, string | undefined]>): string {
  return (
    entries
      .map(([folder, branch]) => [`worktree ${toPosix(folder)}`, 'HEAD 9999999999999999999999999999999999999999', branch === undefined ? 'detached' : `branch refs/heads/${branch}`, ''].join('\n'))
      .join('\n') + '\n'
  );
}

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
      const { exec, calls } = fake([
        [/^git worktree list --porcelain$/, listing([[real, 'main'], [wt, 'fix/kan-8-the-fix']])],
        [/^git worktree remove /, () => {
          linkGoneWhenGitRan = !fs.existsSync(path.join(wt, 'node_modules')) && fs.existsSync(path.join(real, 'node_modules', 'x.txt'));
          return '';
        }],
      ]);
      assert.equal(removeWorktree(p, wt, exec), true);
      assert.equal(linkGoneWhenGitRan, true, 'by the time git runs, the link is gone and the real files are intact');
      assert.deepEqual(calls.map((c) => [lineOf(c), c.cwd]), [
        ['git worktree list --porcelain', real],
        ['git -c core.autocrlf=true status --porcelain', wt],
        [`git worktree remove --force ${wt}`, real],
      ]);
      assert.ok(fs.existsSync(path.join(real, 'node_modules', 'x.txt')));
    } finally {
      removeNodeModulesLink(wt);
    }
  });
});

test('removeWorktree removes the link first and then the engine worktree, and the engine checkout keeps its node_modules (R78)', () => {
  inTempDir((dir) => {
    const engine = path.join(dir, 'gavriq-test-engine');
    const p: RepoPaths = { sandBenchReal: path.join(dir, 'sand-bench-enterprise'), sandBenchClean: path.join(dir, 'clean'), engineRoot: engine };
    const wt = path.join(dir, 'gte-jw-kan-8');
    fs.mkdirSync(path.join(engine, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(engine, 'node_modules', 'x.txt'), 'keep me');
    fs.mkdirSync(wt);
    linkDirectory(path.join(engine, 'node_modules'), path.join(wt, 'node_modules'));
    try {
      let linkGoneWhenGitRan: boolean | undefined;
      const { exec, calls } = fake([
        [/^git worktree list --porcelain$/, listing([[engine, 'main'], [wt, 'claude/jira-kan-8-the-fix']])],
        [/^git worktree remove /, () => {
          linkGoneWhenGitRan = !fs.existsSync(path.join(wt, 'node_modules')) && fs.existsSync(path.join(engine, 'node_modules', 'x.txt'));
          return '';
        }],
      ]);
      assert.equal(removeWorktree(p, wt, exec), true);
      assert.equal(linkGoneWhenGitRan, true, 'by the time git runs, the link is gone and the engine checkout\'s files are intact');
      assert.deepEqual(calls.map((c) => [lineOf(c), c.cwd]), [
        ['git worktree list --porcelain', engine],
        ['git -c core.autocrlf=true status --porcelain', wt],
        [`git worktree remove --force ${wt}`, engine],
      ]);
      assert.equal(fs.readFileSync(path.join(engine, 'node_modules', 'x.txt'), 'utf8'), 'keep me');
    } finally {
      removeNodeModulesLink(wt);
    }
  });
});

test('removeWorktree removes an engine worktree from the engine repository', () => {
  const { exec, calls } = fake([[/^git worktree list --porcelain$/, listing([[paths.engineRoot, 'main'], [ENG_WT, 'claude/jira-kan-123-fix-login']])]]);
  assert.equal(removeWorktree(paths, ENG_WT, exec), true);
  assert.deepEqual(calls.map((c) => [lineOf(c), c.cwd]), [
    ['git worktree list --porcelain', paths.engineRoot],
    ['git -c core.autocrlf=true status --porcelain', ENG_WT],
    [`git worktree remove --force ${ENG_WT}`, paths.engineRoot],
  ]);
});

test('removeWorktree keeps a worktree with uncommitted changes: it throws naming the path and removes nothing (audit finding 14)', () => {
  const { exec, calls } = fake([
    [/^git worktree list --porcelain$/, listing([[paths.engineRoot, 'main'], [ENG_WT, 'claude/jira-kan-123-fix-login']])],
    [/^git -c core.autocrlf=true status --porcelain$/, ' M apps/api/src/catalog/x.ts\n?? tests/new.test.ts\n'],
  ]);
  assert.throws(() => removeWorktree(paths, ENG_WT, exec), (e: Error) => e.message.includes(ENG_WT) && /uncommitted changes \(2 paths\)/.test(e.message));
  assert.ok(!calls.some((c) => /worktree remove/.test(lineOf(c))), 'nothing removed');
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

test("removeWorktree refuses the operator's own sbe-wt-* worktrees, which sit where this app's would", () => {
  // These four exist beside the real Sand Bench checkout today, and git lists them as real worktrees.
  for (const name of ['sbe-wt-commit', 'sbe-wt-kan2820', 'sbe-wt-pageauth', 'sbe-wt-sfs-integration', 'gte-jw-main', 'gte-jw-kan', 'gte-jw-123', 'sbe-wt-kan-12-extra', 'sbe-wt-KAN-12']) {
    const own = path.join(BASE, name);
    const { exec, calls } = fake([[/^git worktree list --porcelain$/, listing([[paths.sandBenchReal, 'main'], [own, 'fix/kan-12-the-fix']])]]);
    assert.throws(() => removeWorktree(paths, own, exec), /refusing/, name);
    assert.equal(calls.length, 0, `no command at all for ${name}, not even the list`);
  }
});

test('removeWorktree refuses a correctly named worktree that is not in the folder this app uses', () => {
  const elsewhere = path.join(BASE, 'elsewhere');
  const apart: RepoPaths = { ...paths, engineRoot: path.join(BASE, 'engines', 'gavriq-test-engine') };
  const cases: Array<[RepoPaths, string]> = [
    [paths, path.join(elsewhere, 'sbe-wt-kan-8')],
    [paths, path.join(elsewhere, 'gte-jw-kan-8')],
    [paths, path.join(BASE, 'sub', '..', 'sub', 'sbe-wt-kan-8')],
    [apart, path.join(BASE, 'gte-jw-kan-8')], // beside Sand Bench, not beside the engine
    [apart, path.join(BASE, 'engines', 'sbe-wt-kan-8')], // beside the engine, not beside Sand Bench
  ];
  for (const [p, bad] of cases) {
    const { exec, calls } = fake([[/^git worktree list --porcelain$/, listing([[bad, 'fix/kan-8-x'], [bad, 'claude/jira-kan-8-x']])]]);
    assert.throws(() => removeWorktree(p, bad, exec), /refusing to remove .*not here/, bad);
    assert.equal(calls.length, 0, `no command for ${bad}`);
  }
});

test('the folder the app uses is compared without regard to case on Windows', (t) => {
  if (process.platform !== 'win32') {
    t.diagnostic('only Windows folds case');
    return;
  }
  const shouty = path.join(BASE.toUpperCase(), 'sbe-wt-kan-8');
  const { exec, calls } = fake([[/^git worktree list --porcelain$/, listing([[path.join(BASE, 'sbe-wt-kan-8'), 'fix/kan-8-x']])]]);
  assert.equal(removeWorktree(paths, shouty, exec), true);
  assert.equal(calls.length, 3);
});

test('removeWorktree does nothing when git does not list the path on a branch this app made', () => {
  const unlisted = (): Array<[string, string | undefined]> => [[paths.sandBenchReal, 'main']];
  const cases: Array<[string, string, Array<[string, string | undefined]>]> = [
    ['not registered at all', SB_WT, unlisted()],
    ['registered on main', SB_WT, [...unlisted(), [SB_WT, 'main']]],
    ['registered on a foreign branch', SB_WT, [...unlisted(), [SB_WT, 'pageauth/work']]],
    ['registered on another issue\'s branch', SB_WT, [...unlisted(), [SB_WT, 'fix/kan-999-other']]],
    ['registered on the engine branch form', SB_WT, [...unlisted(), [SB_WT, 'claude/jira-kan-123-x']]],
    ['registered with a detached HEAD', SB_WT, [...unlisted(), [SB_WT, undefined]]],
    ['a branch that only starts like ours', SB_WT, [...unlisted(), [SB_WT, 'fix/kan-123x-y']]],
    ['engine worktree on the Sand Bench branch form', ENG_WT, [[paths.engineRoot, 'main'], [ENG_WT, 'fix/kan-123-x']]],
    ['engine worktree on main', ENG_WT, [[paths.engineRoot, 'main'], [ENG_WT, 'main']]],
  ];
  for (const [label, target, entries] of cases) {
    const { exec, calls } = fake([[/^git worktree list --porcelain$/, listing(entries)]]);
    assert.equal(removeWorktree(paths, target, exec), false, label);
    assert.deepEqual(calls.map(lineOf), ['git worktree list --porcelain'], `${label}: only the list ran, no remove`);
  }

  // A listed entry whose folder is gone (prunable) is not a worktree to remove either.
  const prunable = `${listing([[SB_WT, 'fix/kan-123-x']]).trimEnd()}\nprunable gitdir file points to non-existent location\n`;
  const gone = fake([[/^git worktree list --porcelain$/, prunable]]);
  assert.equal(removeWorktree(paths, SB_WT, gone.exec), false);
  assert.equal(gone.calls.length, 1);
});

test('removeWorktree leaves the node_modules link alone when it does nothing (real file system)', () => {
  inTempDir((dir) => {
    const real = path.join(dir, 'sand-bench-enterprise');
    const p: RepoPaths = { sandBenchReal: real, sandBenchClean: path.join(dir, 'clean'), engineRoot: path.join(dir, 'engine') };
    const wt = path.join(dir, 'sbe-wt-kan-8');
    fs.mkdirSync(path.join(real, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(real, 'node_modules', 'x.txt'), 'keep me');
    fs.mkdirSync(wt);
    const link = path.join(wt, 'node_modules');
    linkDirectory(path.join(real, 'node_modules'), link);
    try {
      const { exec, calls } = fake([[/^git worktree list --porcelain$/, listing([[real, 'main'], [wt, 'somebody/elses-work']])]]);
      assert.equal(removeWorktree(p, wt, exec), false);
      assert.equal(calls.length, 1);
      assert.ok(fs.lstatSync(link).isSymbolicLink(), 'the link is still there');
      assert.equal(fs.readFileSync(path.join(link, 'x.txt'), 'utf8'), 'keep me');
    } finally {
      removeNodeModulesLink(wt);
    }
  });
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
  // What was actually sent carries the branch's own key, in the title and in the body.
  assert.match(at(create.args, create.args.indexOf('--title') + 1), /\bKAN-123\b/);
  assert.match(at(create.args, create.args.indexOf('--body') + 1), /\bKAN-123\b/);
});

test('openPr throws, and runs nothing, unless the title and the body both carry the branch\'s own Jira key', () => {
  const cases: Array<[string, Partial<typeof PR>]> = [
    ['title without a key', { title: 'let editors export the report' }],
    ['body without a key', { body: 'Editors can now export.' }],
    ['a lower-case key is not a key', { title: 'kan-123: export' }],
    ['a key glued to letters is not a key', { body: 'see XKAN-123x' }],
    ['a longer number is not the key', { title: 'KAN-1234: export' }],
    ['empty body', { body: '' }],
    // Things that look like keys but are not the branch's key.
    ['UTF-8 in the title, the key only in the body', { title: 'Fix UTF-8 export' }],
    ['SHA-256 and ISO-8601 in the body, no key', { body: 'Hashes with SHA-256, dates as ISO-8601.' }],
    ['another issue\'s key in the title', { title: 'KAN-999: export' }],
    ['another issue\'s key in the body', { body: 'Fixes KAN-999.' }],
  ];
  for (const [label, over] of cases) {
    const { exec, calls } = fake([noExistingPr, createReply]);
    assert.throws(() => openPr(CWD, { ...PR, ...over }, exec), /Jira key KAN-123/, label);
    assert.equal(calls.length, 0, label);
  }
  // The key comes from the branch: other keys and the engine branch form work the same way.
  const other = fake([noExistingPr, createReply]);
  openPr(CWD, { title: 'ABC-5: tidy', body: 'Fixes ABC-5 (see also KAN-1)', branch: 'claude/jira-abc-5-tidy-up', repo: 'engine' }, other.exec);
  assert.ok(indexOfCall(other.calls, /^gh pr create /) >= 0);
  assert.throws(() => openPr(CWD, { title: 'KAN-1: tidy', body: 'KAN-1', branch: 'claude/jira-abc-5-tidy-up', repo: 'engine' }, fake().exec), /Jira key ABC-5/);
});

test('openPr text over 30,000 characters is refused by name before anything runs', () => {
  const title = 'KAN-123: export';
  const head = 'Fixes KAN-123. ';
  const bodyOf = (total: number): string => head + 'y'.repeat(total - title.length - head.length);

  const tooLong = fake([noExistingPr, createReply]);
  assert.throws(() => openPr(CWD, { ...PR, title, body: bodyOf(30_001) }, tooLong.exec), /PR text too long: .*30001 characters/);
  assert.equal(tooLong.calls.length, 0, 'not even the list or the push ran');

  const justFits = fake([noExistingPr, createReply]);
  openPr(CWD, { ...PR, title, body: bodyOf(30_000) }, justFits.exec);
  assert.ok(indexOfCall(justFits.calls, /^gh pr create /) >= 0, 'exactly 30,000 characters is allowed');
});

test('openPr lists first, then pushes (never forced), and pushes before it creates', () => {
  const { exec, calls } = fake([noExistingPr, createReply]);
  openPr(CWD, PR, exec);
  const push = indexOfCall(calls, /^git push /);
  const list = indexOfCall(calls, /^gh pr list /);
  const create = indexOfCall(calls, /^gh pr create /);
  assert.ok(push >= 0 && list >= 0 && create >= 0);
  assert.ok(list < push && push < create, 'list, then push, then create');
  assert.deepEqual(at(calls, push).args, ['push', '-u', 'origin', PR.branch]);
  assert.equal(at(calls, push).cwd, CWD);
  for (const c of calls) {
    for (const a of c.args) {
      assert.ok(!/^(--force|-f|--force-with-lease|--force-if-includes|--admin)$/.test(a) && !a.startsWith('+'), `${lineOf(c)} has no force or refspec-force argument`);
    }
  }
});

const SB_REPO_URL = 'https://github.com/gavriq/sand-bench-enterprise';
const prList = (...prs: Array<[number, string]>): Rule => [/^gh pr list /, JSON.stringify(prs.map(([number, state]) => ({ number, url: `${SB_REPO_URL}/pull/${number}`, state })))];

test('openPr asks for every PR on the branch, and reuses an open or merged one instead of creating a second', () => {
  const open = fake([prList([7, 'OPEN']), createReply]);
  assert.deepEqual(openPr(CWD, PR, open.exec), { repo: 'sand-bench', number: 7, url: `${SB_REPO_URL}/pull/7`, merged: false });
  assert.equal(indexOfCall(open.calls, /^gh pr create /), -1, 'no second PR');
  assert.deepEqual(at(open.calls, indexOfCall(open.calls, /^gh pr list /)).args, ['pr', 'list', '--head', PR.branch, '--state', 'all', '--json', 'number,url,state']);
  const openList = indexOfCall(open.calls, /^gh pr list /);
  const openPush = indexOfCall(open.calls, /^git push /);
  assert.ok(openList >= 0 && openPush > openList, 'an open PR is pushed to (so new commits reach it), after the list');
  assert.deepEqual(at(open.calls, openPush).args, ['push', '-u', 'origin', PR.branch]);

  const merged = fake([prList([9, 'MERGED']), createReply]);
  assert.deepEqual(openPr(CWD, { ...PR, repo: 'engine' }, merged.exec), { repo: 'engine', number: 9, url: `${SB_REPO_URL}/pull/9`, merged: true });
  assert.equal(indexOfCall(merged.calls, /^gh pr create /), -1);
  assert.equal(indexOfCall(merged.calls, /^git push /), -1, 'a merged PR is returned with no push');
  assert.deepEqual(merged.calls.map(lineOf), [`gh pr list --head ${PR.branch} --state all --json number,url,state`]);

  // An open PR wins over an older merged one (and is pushed to); a closed one is not reused.
  const both = fake([prList([3, 'MERGED'], [4, 'OPEN'])]);
  assert.equal(openPr(CWD, PR, both.exec).number, 4);
  assert.ok(indexOfCall(both.calls, /^git push /) >= 0);

  const closed = fake([prList([5, 'CLOSED']), createReply]);
  assert.equal(openPr(CWD, PR, closed.exec).number, 412, 'a closed PR is not reused, a new one is created');
  const closedList = indexOfCall(closed.calls, /^gh pr list /);
  const closedPush = indexOfCall(closed.calls, /^git push /);
  const closedCreate = indexOfCall(closed.calls, /^gh pr create /);
  assert.ok(closedList < closedPush && closedPush < closedCreate, 'list, push, create');
});

test('openPr after a merge does not push, so a deleted remote branch or a rejected push cannot get in the way', () => {
  const rejected: Rule = [/^git push /, () => { throw exitError(1); }];
  const merged = fake([prList([9, 'MERGED']), rejected]);
  assert.equal(openPr(CWD, PR, merged.exec).merged, true, 'a merged PR is found even though a push would be rejected');
  assert.equal(indexOfCall(merged.calls, /^git push /), -1);

  // An open PR whose push is rejected is an error, not a quiet success.
  const open = fake([prList([7, 'OPEN']), rejected]);
  assert.throws(() => openPr(CWD, PR, open.exec), /exit code 1/);
});

test('openPr takes the PR number from the URL gh prints, last non-empty line', () => {
  const noisy = fake([noExistingPr, [/^gh pr create /, 'Warning: 1 uncommitted change\nhttps://github.com/gavriq/gavriq-test-engine/pull/55\n\n\n']]);
  assert.deepEqual(openPr(CWD, { ...PR, repo: 'engine' }, noisy.exec), { repo: 'engine', number: 55, url: 'https://github.com/gavriq/gavriq-test-engine/pull/55', merged: false });

  for (const out of ['', '\n\n', 'https://github.com/gavriq/x/issues/12', 'https://github.com/gavriq/x/pull/', 'pull/12 created', 'https://github.com/gavriq/x/pull/12/files']) {
    const bad = fake([noExistingPr, [/^gh pr create /, out]]);
    assert.throws(() => openPr(CWD, PR, bad.exec), /pull request|\/pull\//i, JSON.stringify(out));
  }
});

test('openPr accepts only the two branch forms createWorktree makes, and nothing else reaches git or gh', () => {
  const bad = [
    '', 'main', 'master', 'HEAD', 'origin/main', 'develop', '-x', '--force', '--upload-pack=x', '+fix/kan-1-x', 'a b',
    'fix/other-thing', 'fix/kan-1', 'fix/kan-1x-y', 'fix/KAN-1-x', 'fix/kan-1:main', 'fix/kan-1-x y', 'fix/kan-1-x\n', 'fix/kan-1-..x',
    'fix/kan-1-x/y', 'claude/jira-kan-1', 'claude/jira-main-x', 'claude/other', 'feature/kan-1-x', ' fix/kan-1-x', 'refs/heads/fix/kan-1-x',
  ];
  for (const branch of bad) {
    const { exec, calls } = fake([noExistingPr, createReply]);
    assert.throws(() => openPr(CWD, { ...PR, title: 'KAN-1: x', body: 'KAN-1', branch }, exec), /branch/i, JSON.stringify(branch));
    assert.equal(calls.length, 0, `no command for ${JSON.stringify(branch)}`);
  }
  for (const branch of ['fix/kan-123-fix-login', 'claude/jira-kan-123-fix-login', 'fix/kan-7-a', 'claude/jira-abc2-45-x-y-z']) {
    const key = /(?:fix\/|claude\/jira-)([a-z0-9]+-\d+)-/.exec(branch)?.[1]?.toUpperCase() ?? '';
    const { exec, calls } = fake([noExistingPr, createReply]);
    openPr(CWD, { ...PR, title: `${key}: x`, body: key, branch }, exec);
    assert.ok(indexOfCall(calls, /^gh pr create /) >= 0, branch);
  }
});

test('openPr does not hide a malformed PR list', () => {
  const bad = fake([[/^gh pr list /, 'not json']]);
  assert.throws(() => openPr(CWD, PR, bad.exec));
  assert.equal(indexOfCall(bad.calls, /^gh pr create /), -1, 'never creates when it could not tell whether one exists');
  assert.equal(indexOfCall(bad.calls, /^git push /), -1, 'and never pushes either');
});

// ---------------------------------------------------------------------------
// prState, onMain, mergerFresh
// ---------------------------------------------------------------------------

const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

test('prState reports merged with the merge commit', () => {
  const { exec, calls } = fake([[/^gh pr view /, JSON.stringify({ state: 'MERGED', mergeCommit: { oid: SHA } })]]);
  assert.deepEqual(prState(PR_URL, exec), { state: 'merged', mergeCommit: SHA });
  assert.deepEqual(calls.map((c) => [c.cmd, c.args]), [['gh', ['pr', 'view', PR_URL, '--json', 'state,mergeCommit,headRefOid,statusCheckRollup']]]);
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
});

test('prState only asks about a pull request URL, and nothing else reaches gh', () => {
  const bad = [
    '', '--repo=evil/x', '-x', 'https://github.com/gavriq/x/issues/12', 'https://github.com/gavriq/x/pull/', 'https://github.com/gavriq/x/pull/12/files',
    'https://github.com/pull/12', 'https://github.com//x/pull/12', 'http://github.com/gavriq/x/pull/12', 'ftp://github.com/gavriq/x/pull/12',
    'https://github.com/gavriq/x/pull/12 --repo evil/x', 'https://github.com/gavriq/x/pull/12\n', ' https://github.com/gavriq/x/pull/12',
    'https://github.com/gavriq/x/pull/1a', 'https://github.com/gavriq/x/y/pull/12', 'gavriq/x#12', '12',
  ];
  for (const url of bad) {
    const { exec, calls } = fake([[/^gh pr view /, JSON.stringify({ state: 'OPEN' })]]);
    assert.throws(() => prState(url, exec), /pull request URL/i, JSON.stringify(url));
    assert.equal(calls.length, 0, `no command for ${JSON.stringify(url)}`);
  }
  for (const url of ['https://github.com/gavriq/x/pull/12', 'https://github.example.com/org/repo-name/pull/7']) {
    const { exec } = fake([[/^gh pr view /, JSON.stringify({ state: 'OPEN' })]]);
    assert.deepEqual(prState(url, exec), { state: 'open' });
  }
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

test('the default Exec has a time limit: a command that runs past it is killed and throws, with no exit status', () => {
  const node = process.execPath;
  const quick = makeDefaultExec(200);
  const started = Date.now();
  assert.throws(
    () => quick(node, ['-e', 'setTimeout(() => {}, 20000)'], os.tmpdir()),
    (e: unknown) => (e as { status?: number | null }).status === null && (e as { code?: string }).code === 'ETIMEDOUT',
  );
  assert.ok(Date.now() - started < 15_000, 'it did not wait for the child to finish');
  // The status is not 1, so onMain's "exit 1 means not on main" does not swallow a timeout.
  const stalled = (): string => quick(node, ['-e', 'setTimeout(() => {}, 20000)'], os.tmpdir());
  assert.throws(() => onMain(os.tmpdir(), SHA, (_cmd, args) => (args[0] === 'fetch' ? '' : stalled())), /ETIMEDOUT|timed out|spawnSync/i);
  // The default limit is generous, and a fast command is unaffected.
  assert.equal(makeDefaultExec(60_000)(node, ['-e', 'process.stdout.write("done")'], os.tmpdir()), 'done');
});

test('the default Exec never prompts: no stdin, and git and gh are told not to ask', () => {
  const node = process.execPath;
  const exec = makeDefaultExec(60_000);
  const print = 'process.stdout.write([process.env.GIT_TERMINAL_PROMPT, process.env.GH_PROMPT_DISABLED, process.env.GCM_INTERACTIVE, process.env.JW_REPOS_TEST_MARKER].join(","))';
  process.env.JW_REPOS_TEST_MARKER = 'passed-through';
  try {
    assert.equal(exec(node, ['-e', print], os.tmpdir()), '0,1,never,passed-through', 'the prompts are off and the caller\'s environment is kept');
  } finally {
    delete process.env.JW_REPOS_TEST_MARKER;
  }
  // stdin is closed, so a program that waits to read gets the end of input at once instead of blocking.
  const reads = "let n = 0; process.stdin.on('data', () => { n += 1; }); process.stdin.on('end', () => process.stdout.write('eof:' + n)); process.stdin.resume();";
  assert.equal(exec(node, ['-e', reads], os.tmpdir()), 'eof:0');
  // What the command wrote to stderr is in the error, so a failure says why.
  assert.throws(() => exec(node, ['-e', 'console.error("no credentials"); process.exit(3)'], os.tmpdir()), (e: unknown) => (e as { status?: number }).status === 3 && /no credentials/.test(String((e as { stderr?: unknown }).stderr)));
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
// A failing check on the worker's own pull request (live fix 2)
// ---------------------------------------------------------------------------

const HEAD = 'b1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const checkRun = (name: string, status: string, conclusion: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  __typename: 'CheckRun', name, status, conclusion, workflowName: 'ci', detailsUrl: 'https://github.com/gavriq/sand-bench-enterprise/actions/runs/9001/job/77', ...more,
});

test('prState asks for the head commit and the checks, and names the failed ones as the merge script counts them', () => {
  const rollup = [
    checkRun('smoke', 'COMPLETED', 'FAILURE'),
    checkRun('long job', 'COMPLETED', 'TIMED_OUT', { detailsUrl: 'https://github.com/gavriq/sand-bench-enterprise/actions/runs/9002/job/1' }),
    checkRun('stopped job', 'COMPLETED', 'CANCELLED', { workflowName: 'nightly-browsers' }),
    checkRun('gate', 'COMPLETED', 'ACTION_REQUIRED', { detailsUrl: 'https://ci.example.com/build/5' }),
    checkRun('never started', 'COMPLETED', 'STARTUP_FAILURE', { workflowName: undefined, detailsUrl: undefined }),
    // Not failed: passed, of no account, and everything still under way (no conclusion yet).
    checkRun('unit', 'COMPLETED', 'SUCCESS'), checkRun('docs', 'COMPLETED', 'NEUTRAL'), checkRun('optional', 'COMPLETED', 'SKIPPED'),
    checkRun('build', 'IN_PROGRESS', ''), checkRun('deploy', 'QUEUED', ''), checkRun('later', 'PENDING', ''), checkRun('waiting', 'WAITING', ''),
    // A commit status has neither field the merge script reads, so it is not counted here either.
    { __typename: 'StatusContext', context: 'external/ci', state: 'FAILURE', targetUrl: 'https://ci.example.com/1' },
    null, 'text', 7,
  ];
  const { exec, calls } = fake([[/^gh pr view /, JSON.stringify({ state: 'OPEN', mergeCommit: null, headRefOid: HEAD, statusCheckRollup: rollup })]]);
  assert.deepEqual(prState(PR_URL, exec), {
    state: 'open',
    headSha: HEAD,
    failedChecks: [
      { name: 'smoke', conclusion: 'FAILURE', workflow: 'ci', runId: '9001' },
      { name: 'long job', conclusion: 'TIMED_OUT', workflow: 'ci', runId: '9002' },
      { name: 'stopped job', conclusion: 'CANCELLED', workflow: 'nightly-browsers', runId: '9001' },
      { name: 'gate', conclusion: 'ACTION_REQUIRED', workflow: 'ci' },
      { name: 'never started', conclusion: 'STARTUP_FAILURE' },
    ],
  });
  assert.deepEqual(calls.map((c) => [c.cmd, c.args]), [['gh', ['pr', 'view', PR_URL, '--json', 'state,mergeCommit,headRefOid,statusCheckRollup']]]);

  // Nothing failed, or nothing to read: the fields are left out and the state is all there is, as before.
  for (const more of [{ headRefOid: HEAD, statusCheckRollup: [checkRun('unit', 'COMPLETED', 'SUCCESS'), checkRun('build', 'IN_PROGRESS', '')] }, { headRefOid: HEAD, statusCheckRollup: [] }, { headRefOid: HEAD, statusCheckRollup: null }, { headRefOid: HEAD, statusCheckRollup: 'x' }]) {
    const quiet = fake([[/^gh pr view /, JSON.stringify({ state: 'OPEN', ...more })]]);
    assert.deepEqual(prState(PR_URL, quiet.exec), { state: 'open', headSha: HEAD }, JSON.stringify(more));
  }
  for (const oid of [undefined, null, '', 7, 'not-a-commit', '--upload-pack=x']) {
    const odd = fake([[/^gh pr view /, JSON.stringify({ state: 'OPEN', headRefOid: oid })]]);
    assert.deepEqual(prState(PR_URL, odd.exec), { state: 'open' }, `head ${JSON.stringify(oid)}`);
  }
  // A merged pull request keeps its merge commit beside the new fields.
  const merged = fake([[/^gh pr view /, JSON.stringify({ state: 'MERGED', mergeCommit: { oid: SHA }, headRefOid: HEAD, statusCheckRollup: [checkRun('smoke', 'COMPLETED', 'FAILURE')] })]]);
  assert.deepEqual(prState(PR_URL, merged.exec), { state: 'merged', mergeCommit: SHA, headSha: HEAD, failedChecks: [{ name: 'smoke', conclusion: 'FAILURE', workflow: 'ci', runId: '9001' }] });
  // What GitHub names a check or a workflow is text from outside: one line, cut, and an odd workflow name is not passed on.
  const odd = fake([[/^gh pr view /, JSON.stringify({ state: 'OPEN', headRefOid: HEAD, statusCheckRollup: [checkRun(`a\nname ${'x'.repeat(200)}`, 'COMPLETED', 'FAILURE', { workflowName: '--repo=evil/x', detailsUrl: 'https://github.com/o/r/actions/runs/12x/job/1' })] })]]);
  const got = prState(PR_URL, odd.exec).failedChecks ?? [];
  assert.equal(got.length, 1);
  assert.ok(got[0]!.name.length <= 100 && !/\n/.test(got[0]!.name) && got[0]!.name.startsWith('a name xxx'), got[0]!.name);
  assert.equal(got[0]!.workflow, undefined);
  assert.equal(got[0]!.runId, undefined);
});

test('pushBranch publishes one branch this app made with a plain push, never forced, and nothing else', () => {
  const { exec, calls } = fake();
  repos.pushBranch(CWD, PR.branch, exec);
  assert.deepEqual(calls.map((c) => [c.cmd, c.args, c.cwd]), [['git', ['push', '-u', 'origin', PR.branch], CWD]], 'the same push openPr makes, and no list, no create');
  repos.pushBranch(ENG_WT, 'claude/jira-kan-123-fix-login', exec);
  assert.deepEqual(at(calls, 1).args, ['push', '-u', 'origin', 'claude/jira-kan-123-fix-login']);
  for (const branch of ['', 'main', 'master', 'HEAD', 'origin/main', '-x', '--force', '--force-with-lease', '+fix/kan-1-x', 'fix/kan-1-x:main', 'fix/other-thing', 'fix/KAN-1-x', 'claude/other', 'refs/heads/fix/kan-1-x', ' fix/kan-1-x', 'fix/kan-1-x y']) {
    const bad = fake();
    assert.throws(() => repos.pushBranch(CWD, branch, bad.exec), /branch/i, JSON.stringify(branch));
    assert.equal(bad.calls.length, 0, `no command for ${JSON.stringify(branch)}`);
  }
  // A push GitHub rejects (the branch moved there) is an error, never retried with force.
  const rejected = fake([[/^git push /, () => { throw exitError(1); }]]);
  assert.throws(() => repos.pushBranch(CWD, PR.branch, rejected.exec), /exit code 1/);
  assert.equal(rejected.calls.length, 1);
});

test('pullBranch brings a branch up to what GitHub has by fast-forward only, for a branch this app made', () => {
  const { exec, calls } = fake();
  repos.pullBranch(CWD, PR.branch, exec);
  assert.deepEqual(calls.map((c) => [c.cmd, c.args, c.cwd]), [['git', ['pull', '--ff-only', 'origin', PR.branch], CWD]]);
  for (const branch of ['', 'main', 'origin/main', '--rebase', '--force', '+fix/kan-1-x', 'fix/other-thing', 'claude/other']) {
    const bad = fake();
    assert.throws(() => repos.pullBranch(CWD, branch, bad.exec), /branch/i, JSON.stringify(branch));
    assert.equal(bad.calls.length, 0, `no command for ${JSON.stringify(branch)}`);
  }
  const diverged = fake([[/^git pull /, () => { throw exitError(128); }]]);
  assert.throws(() => repos.pullBranch(CWD, PR.branch, diverged.exec), /exit code 128/, 'a branch that cannot be fast-forwarded is an error, not a merge or a reset');
});

test('baseChecksRed reads the newest completed run of that workflow on main, in the pull request\'s repository', () => {
  const runs = (...conclusions: string[]): Rule => [/^gh run list /, JSON.stringify(conclusions.map((conclusion) => ({ conclusion })))];
  const { exec, calls } = fake([runs('failure')]);
  assert.equal(repos.baseChecksRed(PR_URL, 'ci', exec), true);
  assert.deepEqual(calls.map((c) => [c.cmd, c.args]), [
    ['gh', ['run', 'list', '--repo', 'gavriq/sand-bench-enterprise', '--branch', 'main', '--workflow', 'ci', '--status', 'completed', '--limit', '1', '--json', 'conclusion']],
  ]);
  assert.equal(at(calls, 0).cwd, process.cwd());
  // Without a workflow name (a check that is not a GitHub Actions job): the newest completed run on main, whatever it is.
  const any = fake([runs('timed_out')]);
  assert.equal(repos.baseChecksRed('https://github.example.com/org/repo-name/pull/7', undefined, any.exec), true);
  assert.deepEqual(at(any.calls, 0).args, ['run', 'list', '--repo', 'github.example.com/org/repo-name', '--branch', 'main', '--status', 'completed', '--limit', '1', '--json', 'conclusion']);
  for (const [conclusion, red] of [['failure', true], ['FAILURE', true], ['timed_out', true], ['startup_failure', true], ['success', false], ['cancelled', false], ['skipped', false], ['neutral', false], ['action_required', false], ['', false]] as Array<[string, boolean]>) {
    assert.equal(repos.baseChecksRed(PR_URL, 'ci', fake([runs(conclusion)]).exec), red, conclusion);
  }
  assert.equal(repos.baseChecksRed(PR_URL, 'ci', fake([runs()]).exec), false, 'no completed run of it on main: main is not known to be red');
  for (const out of ['', 'not json', '{}', 'null', '[7]', '[{"conclusion":7}]']) {
    assert.throws(() => repos.baseChecksRed(PR_URL, 'ci', fake([[/^gh run list /, out]]).exec), /checks of main/i, JSON.stringify(out));
  }
  // Only a pull request URL and a plain workflow name reach gh.
  for (const url of ['', '--repo=evil/x', 'https://github.com/gavriq/x/issues/12', 'https://github.com/-x/y/pull/1', 'https://github.com/x/-y/pull/1', 'http://github.com/gavriq/x/pull/12', 'https://github.com/gavriq/x/pull/12/files']) {
    const bad = fake([runs('failure')]);
    assert.throws(() => repos.baseChecksRed(url, 'ci', bad.exec), /pull request URL/i, JSON.stringify(url));
    assert.equal(bad.calls.length, 0);
  }
  for (const workflow of ['', '-x', '--repo=evil/x', 'a\nb', 'x'.repeat(101), 'ci;rm']) {
    const bad = fake([runs('failure')]);
    assert.throws(() => repos.baseChecksRed(PR_URL, workflow, bad.exec), /workflow/i, JSON.stringify(workflow));
    assert.equal(bad.calls.length, 0);
  }
  for (const workflow of ['ci', 'CI checks (pull request)', 'build-and-test', '.github/workflows/ci.yml', 'ci_2']) {
    assert.equal(repos.baseChecksRed(PR_URL, workflow, fake([runs('success')]).exec), false, workflow);
  }
});

test('failedCheckLog reads what the failed jobs of one run wrote, once, and gives back all of it', () => {
  const { exec, calls } = fake([[/^gh run view /, 'smoke\tTypecheck\t2026-12-24T10:00:00Z tests/x.test.ts(3,1): error TS2532: Object is possibly undefined.\n']]);
  assert.match(repos.failedCheckLog(PR_URL, '9001', exec), /error TS2532/);
  assert.deepEqual(calls.map((c) => [c.cmd, c.args]), [['gh', ['run', 'view', '9001', '--repo', 'gavriq/sand-bench-enterprise', '--log-failed']]]);
  assert.equal(at(calls, 0).cwd, process.cwd());
  // The step that failed can stand at the start of a long log, with the job's clean-up behind it: nothing is cut here.
  const long = fake([[/^gh run view /, `THE START${'a'.repeat(300_000)}THE END`]]);
  const whole = repos.failedCheckLog(PR_URL, '9001', long.exec);
  assert.equal(whole.length, 300_016, 'a long log whole, not only its end');
  assert.ok(whole.startsWith('THE START') && whole.endsWith('THE END'));
  for (const id of ['', '12x', '-1', '--log', '9001 --repo evil/x', '1'.repeat(21)]) {
    const bad = fake();
    assert.throws(() => repos.failedCheckLog(PR_URL, id, bad.exec), /run id/i, JSON.stringify(id));
    assert.equal(bad.calls.length, 0);
  }
  const noUrl = fake();
  assert.throws(() => repos.failedCheckLog('https://github.com/gavriq/x/issues/12', '9001', noUrl.exec), /pull request URL/i);
  assert.equal(noUrl.calls.length, 0);
});

// ---------------------------------------------------------------------------
// Merge policy
// ---------------------------------------------------------------------------

/** An answer to `gh pr list --head <branch...>` for one branch prefix only. */
const prListFor = (branchPrefix: string, ...prs: Array<[number, string]>): Rule => [
  new RegExp(`^gh pr list --head ${branchPrefix.replace('/', '\\/')}`),
  JSON.stringify(prs.map(([number, state]) => ({ number, url: `${SB_REPO_URL}/pull/${number}`, state }))),
];

/** Runs every exported function that runs commands, with one recording Exec, and returns what it ran. */
function runEverything(): Call[] {
  const porcelain = listing([[paths.sandBenchReal, 'main'], [SB_WT, 'fix/kan-123-fix-login'], [paths.engineRoot, 'main'], [ENG_WT, 'claude/jira-kan-123-fix-login']]);
  let registered = false;
  const { exec, calls } = fake([
    [/^git worktree list --porcelain$/, () => (registered ? porcelain : '')],
    [/^git rev-parse --verify --quiet refs\/heads\/fix\/kan-124/, '8888888888888888888888888888888888888888\n'],
    NO_SUCH_BRANCH,
    prListFor('fix/kan-125', [7, 'OPEN']),
    prListFor('fix/kan-126', [8, 'MERGED']),
    noExistingPr,
    createReply,
    [/^gh pr view /, JSON.stringify({ state: 'MERGED', mergeCommit: { oid: SHA } })],
    [/^gh run list /, '[{"conclusion":"failure"}]'],
    [/^gh run view /, 'the log of the failed job'],
  ]);
  createWorktree(paths, 'sand-bench', 'KAN-123', 'Fix login', exec, noLink);
  createWorktree(paths, 'sand-bench', 'KAN-124', 'Existing branch', exec, noLink);
  createWorktree(paths, 'engine', 'KAN-123', 'Fix login', exec, noLink);
  registered = true;
  createWorktree(paths, 'engine', 'KAN-123', 'Fix login', exec, noLink);
  removeWorktree(paths, SB_WT, exec);
  removeWorktree(paths, ENG_WT, exec);
  openPr(CWD, PR, exec);
  openPr(CWD, { ...PR, title: 'KAN-125: open', body: 'KAN-125', branch: 'fix/kan-125-already-open' }, exec);
  openPr(CWD, { ...PR, title: 'KAN-126: merged', body: 'KAN-126', branch: 'fix/kan-126-already-merged' }, exec);
  prState(PR_URL, exec);
  onMain(CWD, SHA, exec);
  // Live fix 2: a later round's commits go to the pull request that exists, and the reads about a failed check.
  repos.pullBranch(CWD, PR.branch, exec);
  repos.pushBranch(CWD, PR.branch, exec);
  repos.baseChecksRed(PR_URL, 'ci', exec);
  repos.failedCheckLog(PR_URL, '9001', exec);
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

test('repos.ts never deletes by walking into folders, so the node_modules link can only be unhooked', () => {
  // Removing the link is an unlink by construction. This scans the whole file, comments included, so it also closes the
  // gap that a delete which walks through a junction behaves differently on different Node versions.
  const source = fs.readFileSync(new URL('../apps/jira-worker/src/repos.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /rmSync/, 'no rmSync anywhere');
  assert.doesNotMatch(source, /recursive/i, 'no recursive delete or option anywhere');
  assert.doesNotMatch(source, /\brm\b|rimraf|\.rm\(/, 'no other delete helper');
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
  assert.equal(pushes.length, 3, 'the new PR, the open PR and a later round\'s commits are pushed; the merged PR is not');
  for (const c of pushes) {
    assert.equal(c.args.length, 4, 'a push is always a plain upstream push of one branch');
    assert.deepEqual(c.args.slice(0, 3), ['push', '-u', 'origin']);
    assert.match(at(c.args, 3), /^(fix\/|claude\/jira-)[a-z][a-z0-9]*-\d+-/, 'and the branch is one this app makes, never main');
  }
  assert.equal(calls.filter((c) => c.args.includes('--force')).length, 2, '--force appears only on the two worktree removals');
  // The one pull is a fast-forward of one of this app's branches: no rebase, no reset, no merge commit of the worker's making.
  const pulls = calls.filter((c) => c.cmd === 'git' && c.args[0] === 'pull');
  assert.equal(pulls.length, 1);
  assert.deepEqual(at(pulls, 0).args.slice(0, 3), ['pull', '--ff-only', 'origin']);
  assert.equal(calls.some((c) => c.cmd === 'git' && ['reset', 'rebase', 'checkout', 'clean', 'commit'].includes(at(c.args, 0))), false);
});

test('a pull request is only opened, read and pushed to: never closed, reopened, edited, labelled, commented on or reviewed', () => {
  const calls = runEverything();
  const gh = calls.filter((c) => c.cmd === 'gh').map((c) => `${c.args[0]} ${c.args[1]}`);
  assert.deepEqual([...new Set(gh)].sort(), ['pr create', 'pr list', 'pr view', 'run list', 'run view'], 'every gh command the module runs');
  for (const c of calls) {
    for (const a of c.args) assert.ok(!/^--(?:add-label|remove-label|label|delete-branch|body-file)$/.test(a), `${a} in ${lineOf(c)}`);
  }
  // The labels the merge agents use (needs-operator, hold, wip, do-not-merge) are a person's: the code has no word for them.
  const code = fs
    .readFileSync(new URL('../apps/jira-worker/src/repos.ts', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join('\n');
  assert.doesNotMatch(code, /label|needs-operator|do-not-merge|['"`](?:edit|close|reopen|comment|review|ready)['"`]/i);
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

// ---------------------------------------------------------------------------
// What the worker's pull request into the test engine may change (R74)
// ---------------------------------------------------------------------------

test('engineFileRefusal: case files, tests and documentation may change (R74)', () => {
  const allowed = [
    'apps/api/src/catalog/kan-cases.ts',
    'apps/api/src/catalog/sandbench-catalog.ts',
    'apps/api/src/catalog/sandbench-route-baseline.json',
    'apps/api/src/catalog/README.md',
    'tests/catalog-kan.test.ts',
    'tests/fixtures/kan/report.json',
    'docs/guide/cases.txt',
    'docs/JIRA-NOTES.md',
    'docs/api/cases.md',
    'NOTES.md',
    'apps/worker/README.md',
  ];
  for (const f of allowed) assert.equal(engineFileRefusal(f), null, f);
});

test('engineFileRefusal: the worker itself, scripts, workflows, instructions, packages, secrets, engine code, deploy and docker files are refused whatever else would allow them (R74)', () => {
  const refused = [
    // Named by the ruling; several of them are markdown, tests or docs, which would otherwise pass.
    'apps/jira-worker/src/close-gate.ts', 'apps/jira-worker/README.md',
    'tests/jira-worker-close-gate.test.ts', 'tests/jira-worker-notes.md',
    'scripts/pr-merger/poll.mjs', 'scripts/README.md',
    '.github/workflows/ci.yml', '.github/skills/plain-language-test-cases/SKILL.md',
    'CLAUDE.md', 'docs/CLAUDE.md', 'AGENTS.md',
    'package.json', 'apps/api/package.json', 'package-lock.json', 'tests/package-lock.json', 'docs/yarn.lock', 'tests/pnpm-lock.yaml',
    '.env', '.env.example', 'tests/.env.local', 'docs/.env',
    'apps/api/src/routes/export.ts', 'apps/api/src/routes/README.md', 'apps/api/src/priority.ts',
    'deploy/compose.yaml', 'deploy/README.md',
    'Dockerfile', 'Dockerfile.worker', 'docker-compose.yml', '.dockerignore', 'docs/docker-deployment.md', 'tests/docker-reclaim.test.ts', 'sit/Dockerfile',
    // Other settings and instruction folders that start with a dot.
    '.agents/skills/x/SKILL.md', '.claude/settings.json', '.vscode/settings.json', 'docs/.hidden/notes.md',
    // Not on the list at all.
    'apps/api/src/catalog/sub/x-cases.ts', 'apps/api/src/catalog/kan-cases.js', 'apps/api/src/catalog/kan-cases.ts.bak',
    'sit/cases/x.sit.ts', 'improvements/kan.json', 'docs/api/openapi.yaml', 'docs/API/openapi.yaml',
    'apps/api/public/catalog/testbench.js', 'tsconfig.json', 'compose.yaml', 'verify_catalog.mjs', 'config/x.json',
    // Another spelling of a refused path is refused too.
    'Apps/Jira-Worker/src/close-gate.md', 'SCRIPTS/notes.md', 'claude.md', 'TESTS/JIRA-WORKER-notes.md', 'tests/Jira-Worker-x.test.ts',
    'apps\\jira-worker\\notes.md', './scripts/notes.md', 'docs/../scripts/notes.md', '../outside.md', '/abs/notes.md', 'D:/x/notes.md',
    '"tests/\\303\\251.md"', '', ' ', 'tests/', 'docs//notes.md',
  ];
  for (const f of refused) {
    const why = engineFileRefusal(f);
    assert.equal(typeof why, 'string', `${JSON.stringify(f)} must be refused`);
    assert.ok((why as string).length > 5, 'with a reason in words');
  }
  assert.equal(engineFileRefusal(7 as unknown as string) === null, false, 'not a path at all');
});

test('engineFileRefusal: the shared modules in the catalogue folder are not case files; every other file there is (R74)', () => {
  const logic = [
    'types.ts', 'plain-language.ts',
    // Not named by the ruling, same kind of file (logic other cases and the engine import): see docs/JIRA-WORKER.md.
    'engine-case-kit.ts', 'literal-check.ts', 'patient-timeouts.ts', 'quality-score.ts', 'sandbench-cleanup.ts', 'sandbench-identity.ts',
    'sandbench-require-sign-in.ts', 'stability.ts', 'user-edits.ts', 'user-pool.ts',
  ];
  for (const name of logic) assert.equal(typeof engineFileRefusal(`apps/api/src/catalog/${name}`), 'string', name);
  assert.equal(typeof engineFileRefusal('apps/api/src/catalog/Types.ts'), 'string', 'another spelling of types.ts');
  // The real folder: every file in it is a case file (or the registry, or a baseline) the worker may change, or one of the modules above.
  const folder = new URL('../apps/api/src/catalog/', import.meta.url);
  const names = fs.readdirSync(folder, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  assert.ok(names.length > 40, 'the catalogue folder was read');
  for (const name of logic) assert.ok(names.includes(name), `${name} is still in the catalogue folder`);
  for (const name of names) {
    assert.equal(engineFileRefusal(`apps/api/src/catalog/${name}`) === null, !logic.includes(name), `${name}: a new shared module must be added to the list in repos.ts`);
  }
});

test('ENGINE_FILES_RULE says in words what engineFileRefusal enforces (R74)', () => {
  for (const must of ['apps/api/src/catalog/', 'types.ts', 'plain-language.ts', 'tests/', 'tests/jira-worker-', 'docs/', 'docs/api/', '.md', 'apps/jira-worker/', 'scripts/', '.github/', 'CLAUDE.md', 'package.json', 'lock files', '.env', 'deploy/', 'docker', 'apps/api/src/']) {
    assert.ok(ENGINE_FILES_RULE.includes(must), must);
  }
  assert.equal(/\n/.test(ENGINE_FILES_RULE), false, 'one line: it goes into prompts, comments and notes');
});

test('TYPE_CHECK: one table says how each repository is type-checked: the compiler itself, no shell, nothing written (live fix 1)', () => {
  assert.deepEqual(Object.keys(TYPE_CHECK).sort(), ['engine', 'sand-bench']);
  for (const [repo, check] of Object.entries(TYPE_CHECK)) {
    assert.ok(check, `${repo} has a type check`);
    assert.equal(check.cmd, 'node', `${repo}: started with node, never npx or a shell`);
    assert.deepEqual([...check.args], ['node_modules/typescript/bin/tsc', '--noEmit', '--pretty', 'false'], repo);
  }
  // It is the check this repository's own script and CI run (`npm run typecheck`).
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts?: Record<string, string> };
  assert.equal(pkg.scripts?.typecheck, 'tsc --noEmit');
  // The command stands in the table and nowhere else in the worker's code.
  const folder = new URL('../apps/jira-worker/src/', import.meta.url);
  for (const name of fs.readdirSync(folder).filter((n) => n.endsWith('.ts') && n !== 'repos.ts')) {
    assert.doesNotMatch(fs.readFileSync(new URL(name, folder), 'utf8'), /typescript\/bin\/tsc/, name);
  }
});

test('the exported surface is exactly the functions the policy tests cover', () => {
  const functions = Object.entries(repos).filter(([, v]) => typeof v === 'function').map(([k]) => k).sort();
  assert.deepEqual(functions, [
    'baseChecksRed', 'createWorktree', 'defaultExec', 'engineFileRefusal', 'failedCheckLog', 'linkDirectory', 'makeDefaultExec', 'mergerFresh', 'onMain', 'openPr', 'prState', 'pullBranch', 'pushBranch',
    'removeNodeModulesLink', 'removeWorktree', 'sanitizeSlug',
  ]);
});

test('the repos.ts header states the merge policy', () => {
  const source = fs.readFileSync(new URL('../apps/jira-worker/src/repos.ts', import.meta.url), 'utf8');
  const header = source.slice(0, source.indexOf('*/') + 2);
  assert.match(header, /never merges/i);
  assert.match(header, /force/i);
  assert.match(header, /real (Sand Bench )?checkout/i);
});
