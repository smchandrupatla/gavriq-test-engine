import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * The claude command the fixer agent runs, looked up each time it is needed.
 *
 * The VS Code extension keeps its command in a folder named for its own version and deletes the old folder when it
 * updates. An agent that remembered the path it saw at start-up then fails every proposal with "spawn ... ENOENT" until
 * someone restarts it. So the path named in CLAUDE_BIN is used only while the file is there; after that the editor's own
 * CLAUDE_CODE_EXECPATH, then the newest installed extension, then plain `claude` on the PATH.
 */
export function resolveClaudeBin(
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = existsSync,
  list: (dir: string) => string[] = (dir) => { try { return readdirSync(dir); } catch { return []; } },
  home: string = os.homedir(),
): string {
  const named = env.CLAUDE_BIN;
  if (named && (!path.isAbsolute(named) || exists(named))) return named;
  const fromEditor = env.CLAUDE_CODE_EXECPATH;
  if (fromEditor && exists(fromEditor)) return fromEditor;
  const dir = path.join(home, '.vscode', 'extensions');
  const versionOf = (name: string) => (/^anthropic\.claude-code-([\d.]+)-/.exec(name)?.[1] ?? '').split('.').map(Number);
  const folders = list(dir)
    .filter((n) => /^anthropic\.claude-code-[\d.]+-/.test(n))
    .sort((a, b) => {
      const x = versionOf(a), y = versionOf(b);
      for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
      return 0;
    });
  for (const name of folders) {
    const exe = path.join(dir, name, 'resources', 'native-binary', process.platform === 'win32' ? 'claude.exe' : 'claude');
    if (exists(exe)) return exe;
  }
  return 'claude';
}

/**
 * Kills the process and, on Windows, its children; falls back to killing just the process if taskkill does not manage.
 * A claude started through the shell is a child of cmd.exe, so killing only the shell left claude running.
 * (Same as killTree in apps/jira-worker/src/claude-run.ts, which can import this one.)
 */
export function killTree(pid: number | undefined, kill: () => void): void {
  if (process.platform === 'win32' && pid !== undefined) {
    const r = spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    if (!r.error && r.status === 0) return;
  }
  kill();
}
