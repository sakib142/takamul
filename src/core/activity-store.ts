import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { slugName, stripHtml } from './text.js';

/**
 * Durable, platform-agnostic record of everything the daemon does: one thread
 * per conversation on ANY bridge (web, telegram, slack), plus a per-turn ledger.
 *
 * Why this exists: session *state* lives in the SessionManager, but it is
 * in-memory and the idle GC deletes it — and transcripts used to be recorded
 * only by the web connector, which is why Telegram work never reached the
 * dashboard. Activity is therefore its own durable store, keyed by the
 * platform-qualified `threadKey`, and the dashboard rows are a *projection*
 * over it joined with live session state.
 */

/** Which markup a stored body is written in, so the UI can render it honestly. */
export type Dialect = 'html' | 'mrkdwn';

export interface ActivityEntry {
  id: number;
  role: 'user' | 'bot';
  /** Body as it was sent to the platform (see `dialect`). */
  text: string;
  dialect: Dialect;
  ts: number;
  /** Who sent it: a human's display name, an agent name, or 'scheduler'. */
  author?: string;
}

export interface ThreadRecord {
  /** Platform-qualified id, e.g. "web:ab12" or "telegram:123:topic:4". */
  threadKey: string;
  platform: string;
  title: string;
  /** A manual rename locks out auto-naming (botmux: titleSource). */
  titleSource?: 'auto' | 'user';
  archived?: boolean;
  createdAt: number;
  lastActivity: number;
  entries: ActivityEntry[];
}

/** One agent turn: what was asked, what it did, and how it ended. */
export interface TurnRecord {
  id: number;
  threadKey: string;
  platform: string;
  agent: string;
  /** Who asked for it. */
  author?: string;
  /** Short preview of the instruction. */
  prompt: string;
  startedAt: number;
  endedAt?: number;
  ok?: boolean;
  durationMs?: number;
  costUsd?: number;
  error?: string;
  /** One-line tool summaries ("Bash: npm test") in call order. */
  tools: string[];
}

export function defaultActivityPath(): string {
  const xdg = process.env.XDG_STATE_HOME;
  const base = xdg && xdg.trim() !== '' ? xdg : join(homedir(), '.local', 'state');
  return join(base, 'takamul', 'activity.json');
}

/**
 * Pre-threadKey web transcripts, imported once so the Flight Log survives.
 * Resolved as a sibling of the activity file so a store pointed at a custom
 * path never imports from the shared state directory.
 */
function legacyWebThreadsPath(activityPath: string): string {
  return join(dirname(activityPath), 'web-threads.json');
}

/** Platform prefix of a threadKey ("telegram:123:topic:4" → "telegram"). */
export function platformOf(threadKey: string): string {
  return threadKey.split(':', 1)[0] ?? 'web';
}

/**
 * Housekeeping input that should never become a thread's title: slash commands,
 * `stop`, and pairing codes. A chat thread is long-lived — naming it after
 * "/cd foo" would be as misleading as leaving it on the first thing ever said.
 */
export function isCommandText(text: string): boolean {
  const t = stripHtml(text).trim();
  if (t === '') return true;
  if (t.startsWith('/')) return true;
  if (/^takamul-id-/i.test(t)) return true;
  return /^(stop|help|status)$/i.test(t);
}

interface Persisted {
  nextId: number;
  nextTurnId: number;
  threads: ThreadRecord[];
  turns: TurnRecord[];
}

export class ActivityStore {
  private threads = new Map<string, ThreadRecord>();
  private turns: TurnRecord[] = [];
  private nextId = 1;
  private nextTurnId = 1;
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly path: string = defaultActivityPath(),
    private readonly maxEntriesPerThread = 500,
    private readonly maxTurns = 1000,
  ) {
    if (existsSync(this.path)) {
      try {
        const raw = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<Persisted>;
        this.nextId = raw.nextId ?? 1;
        this.nextTurnId = raw.nextTurnId ?? 1;
        for (const t of raw.threads ?? []) this.threads.set(t.threadKey, t);
        this.turns = raw.turns ?? [];
      } catch {
        // A corrupt store is not fatal; history just starts over.
      }
    } else {
      this.importLegacyWebThreads();
    }
    this.retitleAuto();
  }

  /**
   * Bring auto-named threads up to date with their most recent instruction.
   * Titles used to be frozen on a thread's first message, which left a
   * long-running chat described by work that finished hours ago.
   */
  private retitleAuto(): void {
    for (const t of this.threads.values()) {
      if (t.titleSource === 'user') continue;
      for (let i = t.entries.length - 1; i >= 0; i--) {
        const e = t.entries[i]!;
        if (e.role !== 'user' || isCommandText(e.text)) continue;
        const next = slugName(stripHtml(e.text));
        if (next !== t.title) {
          t.title = next;
          this.scheduleFlush();
        }
        break;
      }
    }
  }

  /** One-time import of the old web-only store (keys become "web:<id>"). */
  private importLegacyWebThreads(): void {
    const legacy = legacyWebThreadsPath(this.path);
    if (!existsSync(legacy)) return;
    try {
      const raw = JSON.parse(readFileSync(legacy, 'utf8')) as {
        nextId?: number;
        threads?: Array<{
          id: string;
          name: string;
          nameSource?: 'auto' | 'user';
          archived?: boolean;
          createdAt: number;
          lastActivity: number;
          entries: Array<{ id: number; role: 'user' | 'bot'; html: string; ts: number; author?: string }>;
        }>;
      };
      for (const t of raw.threads ?? []) {
        this.threads.set(`web:${t.id}`, {
          threadKey: `web:${t.id}`,
          platform: 'web',
          title: t.name,
          titleSource: t.nameSource,
          archived: t.archived,
          createdAt: t.createdAt,
          lastActivity: t.lastActivity,
          entries: (t.entries ?? []).map((e) => ({
            id: e.id,
            role: e.role,
            text: e.html,
            dialect: 'html' as const,
            ts: e.ts,
            author: e.author,
          })),
        });
      }
      this.nextId = raw.nextId ?? 1;
      if (this.threads.size > 0) this.scheduleFlush();
    } catch {
      // A legacy store we cannot read is simply not imported.
    }
  }

  allocateEntryId(): number {
    return this.nextId++;
  }

  get(threadKey: string): ThreadRecord | undefined {
    return this.threads.get(threadKey);
  }

  list(): ThreadRecord[] {
    return [...this.threads.values()].sort((a, b) => b.lastActivity - a.lastActivity);
  }

  /** Threads shown in overview/telemetry: closed ones drop out. */
  listActive(): ThreadRecord[] {
    return this.list().filter((t) => !t.archived);
  }

  append(threadKey: string, entry: ActivityEntry): void {
    let t = this.threads.get(threadKey);
    if (!t) {
      t = {
        threadKey,
        platform: platformOf(threadKey),
        title:
          entry.role === 'user' && !isCommandText(entry.text)
            ? slugName(stripHtml(entry.text))
            : 'session',
        titleSource: 'auto',
        createdAt: entry.ts,
        lastActivity: entry.ts,
        entries: [],
      };
      this.threads.set(threadKey, t);
    }
    // Auto-named threads track the CURRENT task, not the first thing ever said.
    // A chat thread (a Telegram DM especially) is long-lived: every new
    // instruction is a new task, and keeping the first message as the title
    // makes the row describe work that finished hours ago. A manual rename
    // still wins, and housekeeping commands never become the title.
    if (entry.role === 'user' && t.titleSource !== 'user' && !isCommandText(entry.text)) {
      t.title = slugName(stripHtml(entry.text));
    }
    // Messaging a closed thread reopens it (fresh sessions start anyway).
    if (t.archived && entry.role === 'user') t.archived = false;
    t.entries.push(entry);
    if (t.entries.length > this.maxEntriesPerThread) {
      t.entries.splice(0, t.entries.length - this.maxEntriesPerThread);
    }
    t.lastActivity = entry.ts;
    this.scheduleFlush();
  }

  edit(threadKey: string, entryId: number, text: string): void {
    const t = this.threads.get(threadKey);
    const e = t?.entries.find((x) => x.id === entryId);
    if (!t || !e) return;
    e.text = text;
    t.lastActivity = Date.now();
    this.scheduleFlush();
  }

  /** Manual rename; wins over auto-naming from then on. Plain text, ≤48 chars. */
  rename(threadKey: string, name: string): boolean {
    const t = this.threads.get(threadKey);
    const clean = stripHtml(name).replace(/\s+/g, ' ').trim().slice(0, 48);
    if (!t || !clean) return false;
    t.title = clean;
    t.titleSource = 'user';
    this.scheduleFlush();
    return true;
  }

  /** Close (archive) or reopen a thread; the transcript always stays. */
  setArchived(threadKey: string, archived: boolean): boolean {
    const t = this.threads.get(threadKey);
    if (!t) return false;
    t.archived = archived;
    this.scheduleFlush();
    return true;
  }

  // ---- turn ledger ----

  startTurn(init: {
    threadKey: string;
    agent: string;
    author?: string;
    prompt: string;
  }): TurnRecord {
    const turn: TurnRecord = {
      id: this.nextTurnId++,
      threadKey: init.threadKey,
      platform: platformOf(init.threadKey),
      agent: init.agent,
      author: init.author,
      prompt: init.prompt.replace(/\s+/g, ' ').trim().slice(0, 160),
      startedAt: Date.now(),
      tools: [],
    };
    this.turns.push(turn);
    if (this.turns.length > this.maxTurns) {
      this.turns.splice(0, this.turns.length - this.maxTurns);
    }
    this.scheduleFlush();
    return turn;
  }

  addTool(turnId: number, summary: string): void {
    const t = this.turns.find((x) => x.id === turnId);
    if (!t) return;
    t.tools.push(summary);
    // Keep a bounded tool trail per turn; the tail is what matters live.
    if (t.tools.length > 200) t.tools.splice(0, t.tools.length - 200);
    this.scheduleFlush();
  }

  finishTurn(
    turnId: number,
    result: { ok: boolean; durationMs?: number; costUsd?: number; error?: string },
  ): void {
    const t = this.turns.find((x) => x.id === turnId);
    if (!t) return;
    t.endedAt = Date.now();
    t.ok = result.ok;
    t.durationMs = result.durationMs ?? t.endedAt - t.startedAt;
    t.costUsd = result.costUsd;
    t.error = result.error;
    this.scheduleFlush();
  }

  /** Most recent turns first — the activity feed. */
  recentTurns(limit = 50, threadKey?: string): TurnRecord[] {
    const src = threadKey ? this.turns.filter((t) => t.threadKey === threadKey) : this.turns;
    // Turns started in the same millisecond fall back to id order, so the feed
    // is stable rather than depending on sort implementation.
    return [...src]
      .sort((a, b) => b.startedAt - a.startedAt || b.id - a.id)
      .slice(0, limit);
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
    const data: Persisted = {
      nextId: this.nextId,
      nextTurnId: this.nextTurnId,
      threads: this.list(),
      turns: this.turns,
    };
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
