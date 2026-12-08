import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProjects, ProjectIndex } from '../src/core/projects.js';

function makeRepo(base: string, ...segments: string[]): string {
  const dir = join(base, ...segments);
  mkdirSync(join(dir, '.git'), { recursive: true });
  writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  return dir;
}

describe('discoverProjects', () => {
  it('finds git repos up to three levels down, skipping noise dirs', () => {
    const root = mkdtempSync(join(tmpdir(), 'cmx-proj-'));
    const a = makeRepo(root, 'alpha');
    const b = makeRepo(root, 'group', 'beta');
    const c = makeRepo(root, 'group', 'sub', 'gamma');
    makeRepo(root, 'l1', 'l2', 'l3', 'too-deep'); // depth 4: not found
    makeRepo(root, 'node_modules', 'dep'); // skipped dir
    const projects = discoverProjects([root]);
    expect(projects.map((p) => p.path).sort()).toEqual([a, b, c].sort());
  });

  it('does not list repos nested inside another repo', () => {
    const root = mkdtempSync(join(tmpdir(), 'cmx-proj-'));
    const outer = makeRepo(root, 'outer');
    makeRepo(outer, 'vendored');
    const projects = discoverProjects([root]);
    expect(projects.map((p) => p.path)).toEqual([outer]);
  });

  it('disambiguates duplicate folder names with the parent dir', () => {
    const root = mkdtempSync(join(tmpdir(), 'cmx-proj-'));
    makeRepo(root, 'team-a', 'api');
    makeRepo(root, 'team-b', 'api');
    const names = discoverProjects([root]).map((p) => p.name).sort();
    expect(names).toEqual(['team-a/api', 'team-b/api']);
  });

  it('excludes worktree roots from discovery', () => {
    const root = mkdtempSync(join(tmpdir(), 'cmx-proj-'));
    makeRepo(root, 'real-project');
    const wtRoot = join(root, 'worktrees');
    makeRepo(wtRoot, 'web-t1-claude');
    const names = discoverProjects([root, wtRoot], [wtRoot]).map((p) => p.name);
    expect(names).toContain('real-project');
    expect(names).not.toContain('web-t1-claude');
  });

  it('ignores missing roots and resolves names case-insensitively', () => {
    const root = mkdtempSync(join(tmpdir(), 'cmx-proj-'));
    makeRepo(root, 'MyApp');
    const index = new ProjectIndex([root, '/nonexistent-root']);
    expect(index.resolveName('myapp')).toBe(join(root, 'MyApp'));
    expect(index.resolveName('ghost')).toBeUndefined();
  });
});
