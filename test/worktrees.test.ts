import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ensureWorktree } from '../src/core/worktrees.js';

// This machine's /usr/bin/git shim may need DEVELOPER_DIR (see README);
// point at the CommandLineTools when present so spawned git works in tests.
const CLT = '/Library/Developer/CommandLineTools';
if (!process.env.DEVELOPER_DIR && existsSync(CLT)) process.env.DEVELOPER_DIR = CLT;

function gitAvailable(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-wtrepo-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  writeFileSync(join(dir, 'a.txt'), 'hello');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync(
    'git',
    ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'],
    { cwd: dir },
  );
  return dir;
}

describe.skipIf(!gitAvailable())('ensureWorktree', () => {
  it('creates a worktree on its own branch and reuses it on resume', async () => {
    const repo = makeRepo();
    const root = mkdtempSync(join(tmpdir(), 'cmx-wtroot-'));
    const first = await ensureWorktree(repo, root, 'web-t1-claude');
    expect(first).toMatchObject({ ok: true, branch: 'codemux/web-t1-claude' });
    if (!first.ok) return;
    expect(existsSync(join(first.path, 'a.txt'))).toBe(true);
    const again = await ensureWorktree(repo, root, 'web-t1-claude');
    expect(again).toEqual(first); // resume reattaches, no second checkout
  });

  it('gives each agent in a thread its own worktree', async () => {
    const repo = makeRepo();
    const root = mkdtempSync(join(tmpdir(), 'cmx-wtroot-'));
    const a = await ensureWorktree(repo, root, 'web-t1-claude');
    const b = await ensureWorktree(repo, root, 'web-t1-reviewer');
    expect(a.ok && b.ok && a.path !== b.path).toBe(true);
  });

  it('fails cleanly outside a git repository', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'cmx-plain-'));
    const root = mkdtempSync(join(tmpdir(), 'cmx-wtroot-'));
    const r = await ensureWorktree(plain, root, 'x');
    expect(r.ok).toBe(false);
  });
});
