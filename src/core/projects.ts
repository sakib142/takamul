import { readdirSync, existsSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { expandHome } from '../config/loader.js';

export interface Project {
  /** Display name: folder name, parent-prefixed when duplicated. */
  name: string;
  /** Absolute path. */
  path: string;
}

const MAX_DEPTH = 3;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.cache', 'vendor']);

function walk(dir: string, depth: number, found: string[], exclude: string[]): void {
  if (exclude.some((e) => dir === e || dir.startsWith(e + '/'))) return;
  if (existsSync(join(dir, '.git'))) {
    found.push(dir);
    return; // a repo's nested repos (worktrees, vendored) are not listed separately
  }
  if (depth >= MAX_DEPTH) return;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.startsWith('.') || SKIP_DIRS.has(entry)) continue;
    const child = join(dir, entry);
    try {
      const st = statSync(child); // statSync follows symlinks; lstat check below
      if (!st.isDirectory()) continue;
    } catch {
      continue;
    }
    walk(child, depth + 1, found, exclude);
  }
}

/**
 * Discover git repositories under the allowed workdir roots, botmux-style:
 * downward only, at most MAX_DEPTH levels, never upward. A directory
 * containing `.git` is a project.
 */
export function discoverProjects(allowedWorkdirs: string[], exclude: string[] = []): Project[] {
  const excludeAbs = exclude.map((e) => resolve(expandHome(e)));
  const paths: string[] = [];
  for (const root of allowedWorkdirs) {
    const abs = resolve(expandHome(root));
    if (!existsSync(abs)) continue;
    // Session worktrees are workspaces, not projects — keep them out of the picker.
    walk(abs, 0, paths, excludeAbs);
  }

  const unique = [...new Set(paths)].sort();
  const nameCount = new Map<string, number>();
  for (const p of unique) {
    const n = basename(p);
    nameCount.set(n, (nameCount.get(n) ?? 0) + 1);
  }
  return unique.map((p) => {
    const n = basename(p);
    const name = (nameCount.get(n) ?? 0) > 1 ? `${basename(join(p, '..'))}/${n}` : n;
    return { name, path: p };
  });
}

/** Cached discovery with a short TTL, so the picker stays fresh but cheap. */
export class ProjectIndex {
  private cache: Project[] | null = null;
  private cachedAt = 0;

  constructor(
    private readonly allowedWorkdirs: string[],
    private readonly ttlMs = 30_000,
    private readonly exclude: string[] = [],
  ) {}

  list(): Project[] {
    const now = Date.now();
    if (!this.cache || now - this.cachedAt > this.ttlMs) {
      this.cache = discoverProjects(this.allowedWorkdirs, this.exclude);
      this.cachedAt = now;
    }
    return this.cache;
  }

  /** Resolve a discovered project name (case-insensitive) to its path. */
  resolveName(name: string): string | undefined {
    const q = name.toLowerCase();
    return this.list().find((p) => p.name.toLowerCase() === q)?.path;
  }
}
