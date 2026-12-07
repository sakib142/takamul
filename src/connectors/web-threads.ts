import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface WebEntry {
  id: number;
  role: 'user' | 'bot';
  html: string;
  ts: number;
}

export interface WebThread {
  id: string;
  /** Short name derived from the first user message. */
  name: string;
  createdAt: number;
  lastActivity: number;
  entries: WebEntry[];
}

export function defaultThreadsPath(): string {
  const xdg = process.env.XDG_STATE_HOME;
  const base = xdg && xdg.trim() !== '' ? xdg : join(homedir(), '.local', 'state');
  return join(base, 'codemux', 'web-threads.json');
}

/** Turn a first message into a short session name ("add exportCsv function…" → "add-exportcsv-function"). */
export function slugName(text: string, max = 32): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .split(/\s+/)
    .join('-')
    .slice(0, max)
    .replace(/-+$/, '');
  return slug || 'session';
}

/**
 * Durable web-thread transcripts and metadata, so the Flight Log and open
 * conversations survive daemon restarts. One JSON file, atomic writes,
 * bounded entries per thread.
 */
export class WebThreadStore {
  private threads = new Map<string, WebThread>();
  private nextId = 1;
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly path: string = defaultThreadsPath(),
    private readonly maxEntriesPerThread = 500,
  ) {
    if (existsSync(this.path)) {
      try {
        const raw = JSON.parse(readFileSync(this.path, 'utf8')) as {
          nextId: number;
          threads: WebThread[];
        };
        this.nextId = raw.nextId ?? 1;
        for (const t of raw.threads ?? []) this.threads.set(t.id, t);
      } catch {
        // A corrupt store is not fatal; history just starts over.
      }
    }
  }

  allocateEntryId(): number {
    return this.nextId++;
  }

  get(threadId: string): WebThread | undefined {
    return this.threads.get(threadId);
  }

  list(): WebThread[] {
    return [...this.threads.values()].sort((a, b) => b.lastActivity - a.lastActivity);
  }

  append(threadId: string, entry: WebEntry): void {
    let t = this.threads.get(threadId);
    if (!t) {
      t = {
        id: threadId,
        name: entry.role === 'user' ? slugName(stripHtml(entry.html)) : 'session',
        createdAt: entry.ts,
        lastActivity: entry.ts,
        entries: [],
      };
      this.threads.set(threadId, t);
    }
    t.entries.push(entry);
    if (t.entries.length > this.maxEntriesPerThread) {
      t.entries.splice(0, t.entries.length - this.maxEntriesPerThread);
    }
    t.lastActivity = entry.ts;
    this.scheduleFlush();
  }

  edit(threadId: string, entryId: number, html: string): void {
    const t = this.threads.get(threadId);
    const e = t?.entries.find((x) => x.id === entryId);
    if (!t || !e) return;
    e.html = html;
    t.lastActivity = Date.now();
    this.scheduleFlush();
  }

  /** Streaming edits arrive every ~150ms; batch disk writes instead. */
  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flush();
    }, 1000);
    this.flushTimer.unref?.();
  }

  flush(): void {
    if (!this.dirty) return;
    this.dirty = false;
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = this.path + '.tmp';
    writeFileSync(
      tmp,
      JSON.stringify({ nextId: this.nextId, threads: this.list() }),
      { mode: 0o600 },
    );
    renameSync(tmp, this.path);
  }
}

export function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}
