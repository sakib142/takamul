import { execFile } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function defaultWorktreeRoot(): string {
  const xdg = process.env.XDG_STATE_HOME;
  const base = xdg && xdg.trim() !== '' ? xdg : join(homedir(), '.local', 'state');
  return join(base, 'codemux', 'worktrees');
}

function git(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: 30_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr.trim() || err.message));
      else resolve(stdout.trim());
    });
  });
}

/**
 * Create (or reuse) a dedicated git worktree for one session, so agents
 * working the same repo in parallel never collide. The branch carries the
 * agent's changes for the user to merge; cleanup is manual for now
 * (`git worktree remove`, `git branch -d`).
 */
export async function ensureWorktree(
  repo: string,
  root: string,
  sessionSlug: string,
): Promise<{ ok: true; path: string; branch: string } | { ok: false; error: string }> {
  if (!existsSync(join(repo, '.git'))) {
    return { ok: false, error: 'not a git repository' };
  }
  const branch = `codemux/${sessionSlug}`;
  const path = join(root, sessionSlug);
  if (existsSync(path)) {
    return { ok: true, path, branch }; // session resumes its existing worktree
  }
  mkdirSync(root, { recursive: true });
  try {
    await git(['worktree', 'add', path, '-b', branch], repo);
    return { ok: true, path, branch };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
