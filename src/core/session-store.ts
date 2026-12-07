import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface StoredSession {
  claudeSessionId: string;
  cwd: string;
  updatedAt: number;
}

export function defaultStatePath(): string {
  const xdg = process.env.XDG_STATE_HOME;
  const base = xdg && xdg.trim() !== '' ? xdg : join(homedir(), '.local', 'state');
  return join(base, 'codemux', 'sessions.json');
}

/**
 * Durable threadKey -> Claude session mapping, so a reply hours later — or
 * after a daemon restart — resumes the same conversation.
 */
export class SessionStore {
  private sessions: Record<string, StoredSession> = {};

  constructor(private readonly path: string = defaultStatePath()) {
    if (existsSync(this.path)) {
      try {
        this.sessions = JSON.parse(readFileSync(this.path, 'utf8'));
      } catch {
        this.sessions = {}; // corrupt store is not fatal; sessions just restart
      }
    }
  }

  get(threadKey: string): StoredSession | undefined {
    return this.sessions[threadKey];
  }

  set(threadKey: string, claudeSessionId: string, cwd: string): void {
    this.sessions[threadKey] = { claudeSessionId, cwd, updatedAt: Date.now() };
    this.persist();
  }

  delete(threadKey: string): void {
    delete this.sessions[threadKey];
    this.persist();
  }

  private persist(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = this.path + '.tmp';
    writeFileSync(tmp, JSON.stringify(this.sessions, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
