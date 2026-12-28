import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { killTree, resolveClaudeBin } from '../apps/fixer-agent/src/claude-bin.js';

const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
const dir = (v: string) => path.join('H', '.vscode', 'extensions', `anthropic.claude-code-${v}-win32-x64`, 'resources', 'native-binary', exe);

test('a path named in CLAUDE_BIN is used while the file is there', () => {
  const named = path.resolve('opt', 'claude');
  assert.equal(resolveClaudeBin({ CLAUDE_BIN: named }, (p) => p === named, () => [], 'H'), named);
});

test('a bare command name in CLAUDE_BIN is used as it is', () => {
  assert.equal(resolveClaudeBin({ CLAUDE_BIN: 'claude' }, () => false, () => [], 'H'), 'claude');
});

test('after an editor update deletes the old folder, the agent finds the newest installed extension instead of failing every proposal', () => {
  const old = path.resolve('H', '.vscode', 'extensions', 'anthropic.claude-code-2.1.346-win32-x64', 'resources', 'native-binary', exe);
  const names = ['anthropic.claude-code-2.1.352-win32-x64', 'anthropic.claude-code-2.1.99-win32-x64', 'saoudrizwan.claude-dev-4.1.30'];
  const there = new Set([dir('2.1.352'), dir('2.1.99')]);
  assert.equal(resolveClaudeBin({ CLAUDE_BIN: old }, (p) => there.has(p), () => names, 'H'), dir('2.1.352'));
});

test('versions compare as numbers, so 2.1.352 is newer than 2.1.99', () => {
  const names = ['anthropic.claude-code-2.1.99-win32-x64', 'anthropic.claude-code-2.1.352-win32-x64'];
  assert.equal(resolveClaudeBin({}, () => true, () => names, 'H'), dir('2.1.352'));
});

test('the editor\'s own CLAUDE_CODE_EXECPATH is preferred when CLAUDE_BIN is gone', () => {
  const editor = path.resolve('somewhere', exe);
  assert.equal(resolveClaudeBin({ CLAUDE_BIN: path.resolve('gone', exe), CLAUDE_CODE_EXECPATH: editor }, (p) => p === editor, () => [], 'H'), editor);
});

test('with nothing installed the command is looked up on the PATH', () => {
  assert.equal(resolveClaudeBin({}, () => false, () => [], 'H'), 'claude');
});

test('a timed-out claude started through the shell dies with the shell, not only the shell', { skip: process.platform !== 'win32' }, async () => {
  // The shell starts a node child that prints its pid and waits, like claude under cmd.exe.
  const shell = spawn(`"${process.execPath}" -e "console.log(process.pid); setTimeout(() => {}, 60000)"`, { shell: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const childPid = Number(await new Promise<string>((done) => shell.stdout!.once('data', (d) => done(String(d).trim()))));
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.ok(alive(childPid));
  killTree(shell.pid, () => shell.kill('SIGKILL'));
  for (let i = 0; i < 50 && alive(childPid); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(alive(childPid), false, 'the program the shell started must be killed too');
});
