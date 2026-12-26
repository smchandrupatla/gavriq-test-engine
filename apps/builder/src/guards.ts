/**
 * What a builder may not do to a repository, checked by code on the finished change and not asked of a model.
 *
 * The two that matter most: a test that exists is never changed or removed (a worker must not make a case pass by
 * weakening what checks it), and what decides how the checks run is never touched.
 */
import type { WorkPolicy } from '../../api/src/app-work.js';

export interface Change { status: 'A' | 'M' | 'D' | string; path: string; mode: string }

/** Protected in every repository, at any depth: automation, dependencies, how the checks run, standing rules, secrets. */
const ALWAYS = [
  '.*/**', '**/.*/**', '**/.*', '**/Dockerfile*', '**/*compose*.y*ml', '**/render.yaml', '**/Makefile', '**/CODEOWNERS',
  '**/package.json', '**/package-lock.json', '**/npm-shrinkwrap.json', '**/yarn.lock', '**/pnpm-lock.yaml', '**/go.mod', '**/go.sum',
  '**/requirements*', '**/pyproject.toml', '**/setup.cfg', '**/tox.ini', '**/pytest.ini', '**/conftest.py', '**/Cargo.*', '**/pom.xml', '**/*.gradle*',
  '**/tsconfig*.json', '**/*.config.*', '**/CLAUDE.md', '**/AGENTS.md', '**/SECURITY.md', '**/*.pem', '**/*.key', '**/*.pfx', '**/node_modules/**',
];
/** Files whose change waits for a person, by a word in the path. The same areas the Jira worker holds for a go-ahead. */
const SENSITIVE = /(?:^|[^a-z])(?:auth\w*|log-?in|sign-?in|sso|mfa|oauth\w*|password\w*|credential\w*|secret\w*|permission\w*|rbac|crypt\w*|encrypt\w*|tenan\w*|session\w*|token\w*|audit\w*|migrations?)(?:[^a-z]|$)/i;
const SECRET = /-----BEGIN [A-Z ]*PRIVATE KEY|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_\w{30,}|\bsk-[A-Za-z0-9_-]{20,}|\bxox[abpr]-[\w-]{10,}|\bATATT[\w=-]{20,}|(?:password|secret|token|api[_-]?key)["']?\s*[:=]\s*["'][^"'\s${}]{12,}["']/i;

/** `*` stays inside one folder, `**` crosses folders; `**` followed by `/x` also matches `x` at the top. */
export function matches(path: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => new RegExp('^' + p.split(/(\*\*\/|\*\*|\*)/).map((part) =>
    part === '**/' ? '(?:.*/)?' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('') + '$', 'i').test(path));
}

export const isTest = (path: string, policy: WorkPolicy): boolean => matches(path, policy.tests);

/** Every reason this change must not be checked in; empty when it may. */
export function refusals(changes: Change[], patch: string, policy: WorkPolicy): string[] {
  const why: string[] = [];
  for (const c of changes) {
    if (matches(c.path, ALWAYS) || matches(c.path, policy.protected)) why.push(`${c.path} is protected; only a person changes it.`);
    else if (c.mode !== '100644' && c.mode !== '100755' && c.status !== 'D') why.push(`${c.path} is a link or a submodule.`);
    else if (isTest(c.path, policy)) { if (c.status !== 'A') why.push(`${c.path} is a test that exists; add a new test file and leave that one as it is.`); }
    else if (!matches(c.path, policy.source)) why.push(`${c.path} is outside the folders a worker may change.`);
  }
  const lines = patch.split('\n').filter((l) => /^[+-](?![+-]{2} )/.test(l));
  if (changes.length > policy.max_files) why.push(`${changes.length} files changed; at most ${policy.max_files}.`);
  if (lines.length > policy.max_lines) why.push(`${lines.length} lines changed; at most ${policy.max_lines}.`);
  if (/^(?:GIT binary patch|Binary files )/m.test(patch)) why.push('The change holds a binary file.');
  if (lines.some((l) => l[0] === '+' && SECRET.test(l))) why.push('The change holds something that looks like a password, key or token.');
  if (!changes.some((c) => c.status === 'A' && isTest(c.path, policy))) why.push('No new test proves the change. Add one that fails without it.');
  if (!changes.some((c) => !isTest(c.path, policy))) why.push('Only tests changed; the application itself did not.');
  return why;
}

export const sensitiveFiles = (changes: Change[]): string[] => changes.map((c) => c.path).filter((p) => SENSITIVE.test(p));
