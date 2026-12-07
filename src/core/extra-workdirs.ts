import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export function defaultExtraWorkdirsPath(): string {
  const xdg = process.env.XDG_STATE_HOME;
  const base = xdg && xdg.trim() !== '' ? xdg : join(homedir(), '.local', 'state');
  return join(base, 'codemux', 'extra-workdirs.json');
}

/**
 * Folders the user granted manually through the console's folder picker.
 * Each grant extends the working-directory allowlist and persists across
 * restarts. Revoke by removing the entry from the JSON file.
 */
export class ExtraWorkdirs {
  private paths: string[] = [];

  constructor(private readonly path: string = defaultExtraWorkdirsPath()) {
    if (existsSync(this.path)) {
      try {
        const raw = JSON.parse(readFileSync(this.path, 'utf8')) as string[];
        this.paths = Array.isArray(raw) ? raw.filter((p) => typeof p === 'string') : [];
      } catch {
        this.paths = [];
      }
    }
  }

  list(): string[] {
    return [...this.paths];
  }

  /**
   * Grant a folder. Returns the resolved path, or an error string. The
   * caller is responsible for having obtained the path through a
   * user-driven picker (modal browser or native dialog).
   */
  grant(rawPath: string): { ok: true; path: string } | { ok: false; error: string } {
    const p = resolve(rawPath);
    let st;
    try {
      st = statSync(p);
    } catch {
      return { ok: false, error: `not found: ${p}` };
    }
    if (!st.isDirectory()) return { ok: false, error: `not a directory: ${p}` };
    if (!this.paths.includes(p)) {
      this.paths.push(p);
      this.persist();
    }
    return { ok: true, path: p };
  }

  /** Merge grants into a live allowlist array (mutates, dedupes). */
  mergeInto(allowlist: string[]): void {
    for (const p of this.paths) {
      if (!allowlist.includes(p)) allowlist.push(p);
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = this.path + '.tmp';
    writeFileSync(tmp, JSON.stringify(this.paths, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
