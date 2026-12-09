import { createServer, type Server, type ServerResponse } from 'node:http';
import type { WebConfig } from '../config/schema.js';
import type {
  IncomingMessage as ChatMessage,
  MessageHandle,
  PlatformConnector,
  PlatformLimits,
  RunStats,
  SessionSnapshot,
  ThreadRef,
} from '../core/types.js';
import { execFile } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { toTelegramHtml } from '../render/markdown.js';
import { resolveWorkdir } from '../config/loader.js';
import type { ExtraWorkdirs } from '../core/extra-workdirs.js';
import type { ProjectIndex } from '../core/projects.js';
import { stripHtml, WebThreadStore } from './web-threads.js';
import { PAGE_HTML } from './web-page.js';

const SKIP_BROWSE = new Set(['node_modules', 'Library', 'Applications']);

/** Token check for LAN-exposed consoles: Bearer header or ?token= (for SSE). */
export function isAuthorized(
  authHeader: string | undefined,
  urlToken: string | null,
  token: string | undefined,
): boolean {
  if (!token) return true; // loopback-only setups need no token
  const presented =
    (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined) ?? urlToken ?? '';
  const a = Buffer.from(presented);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** List browsable subfolders of a directory (used by the picker modal). */
export function listFolders(dir: string): Array<{ name: string; path: string; isRepo: boolean }> {
  const out: Array<{ name: string; path: string; isRepo: boolean }> = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries.sort()) {
    if (name.startsWith('.') || SKIP_BROWSE.has(name)) continue;
    const p = join(dir, name);
    try {
      if (!statSync(p).isDirectory()) continue;
    } catch {
      continue;
    }
    out.push({ name, path: p, isRepo: existsSync(join(p, '.git')) });
    if (out.length >= 200) break;
  }
  return out;
}

interface WebThreadRef extends ThreadRef {
  platform: 'web';
  thread: string;
}

interface WebHandle extends MessageHandle {
  platform: 'web';
  id: number;
  thread: string;
}

export interface AgentInfo {
  name: string;
  runner: string;
  model?: string;
}

/** Injected by the daemon after the SessionManager exists. */
export interface OverviewProvider {
  uptimeMs(): number;
  platforms(): string[];
  sessions(): SessionSnapshot[];
  stats(): RunStats;
  maxConcurrent(): number;
}

/**
 * Local console connector: serves the Mission Console SPA on 127.0.0.1 and
 * streams post/edit events to it over SSE. Threads and transcripts persist
 * in a WebThreadStore so the Flight Log survives restarts.
 */
export class WebConnector implements PlatformConnector {
  readonly platform = 'web';
  readonly limits: PlatformLimits = {
    maxMessageChars: 100_000,
    minEditIntervalMs: 150,
  };

  private server: Server | null = null;
  private clients = new Set<ServerResponse>();
  private overview: OverviewProvider | null = null;
  private handler: ((msg: ChatMessage) => void) | null = null;
  /** Thread -> when the user last opened it; a finished turn only "holds" until seen. */
  private acked = new Map<string, number>();

  private nativePickInFlight = false;

  constructor(
    private readonly config: WebConfig,
    private readonly agents: AgentInfo[] = [],
    private readonly projects?: ProjectIndex,
    private readonly store: WebThreadStore = new WebThreadStore(),
    /** Live allowlist array shared with ACL/discovery; grants are pushed into it. */
    private readonly roots: string[] = [],
    private readonly extras?: ExtraWorkdirs,
  ) {}

  setOverviewProvider(p: OverviewProvider): void {
    this.overview = p;
  }

  /**
   * Post a message into a thread as if the local user sent it — used by the
   * scheduler. Records the transcript entry, broadcasts it, and routes it
   * through the same message handler as /api/message.
   */
  injectUserMessage(thread: string, text: string, opts: { agent?: string; cwd?: string } = {}): void {
    if (!this.handler) return;
    const entry = {
      id: this.store.allocateEntryId(),
      role: 'user' as const,
      html: toTelegramHtml(text),
      ts: Date.now(),
    };
    this.store.append(thread, entry);
    this.broadcast({ op: 'post', thread, ...entry });
    const ref: WebThreadRef = { platform: 'web', thread };
    this.handler({
      platform: 'web',
      threadKey: `web:${thread}`,
      threadRef: ref,
      userId: 'scheduler',
      channelId: 'web',
      text,
      kind: 'dm',
      ...(opts.agent ? { agent: opts.agent } : {}),
      ...(opts.cwd ? { cwd: opts.cwd } : {}),
    });
  }

  async start(handler: (msg: ChatMessage) => void): Promise<void> {
    this.handler = handler;
    this.server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');

      if (req.method === 'GET' && url.pathname === '/') {
        // The shell is public; every data endpoint below is token-gated.
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(PAGE_HTML);
        return;
      }

      if (!isAuthorized(req.headers.authorization, url.searchParams.get('token'), this.config.token)) {
        res.writeHead(401).end('missing or invalid token');
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        });
        res.write(':connected\n\n');
        this.clients.add(res);
        req.on('close', () => this.clients.delete(res));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/agents') {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify(this.agents.map((a) => a.name)));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/projects') {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(
          JSON.stringify({
            projects: this.projects?.list() ?? [],
            default: this.config.cwd ?? null,
            manual: this.extras?.list().map((p) => ({ name: basename(p), path: p })) ?? [],
            caps: { nativePicker: process.platform === 'darwin' },
          }),
        );
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/fs') {
        const p = url.searchParams.get('path');
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        if (!p) {
          const rootSet = [...new Set([...this.roots.map((r) => resolve(r)), homedir()])];
          res.end(
            JSON.stringify({
              path: null,
              parent: null,
              dirs: rootSet
                .filter((r) => existsSync(r))
                .map((r) => ({ name: r, path: r, isRepo: existsSync(join(r, '.git')) })),
            }),
          );
          return;
        }
        const abs = resolve(p);
        res.end(
          JSON.stringify({
            path: abs,
            parent: abs === '/' ? null : resolve(abs, '..'),
            dirs: listFolders(abs),
          }),
        );
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/workdir') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          let parsed: { path?: string };
          try {
            parsed = JSON.parse(body);
          } catch {
            res.writeHead(400).end('bad json');
            return;
          }
          if (!parsed.path || !this.extras) {
            res.writeHead(400).end('missing path');
            return;
          }
          const granted = this.extras.grant(parsed.path);
          if (!granted.ok) {
            res.writeHead(400).end(granted.error);
            return;
          }
          this.extras.mergeInto(this.roots); // effective immediately for ACL//cd/discovery
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ name: basename(granted.path), path: granted.path }));
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/pick-native') {
        if (process.platform !== 'darwin') {
          res.writeHead(501).end('native folder dialog is only available on macOS');
          return;
        }
        if (this.nativePickInFlight) {
          res.writeHead(409).end('a folder dialog is already open');
          return;
        }
        this.nativePickInFlight = true;
        const child = execFile(
          'osascript',
          ['-e', 'POSIX path of (choose folder with prompt "Choose a project folder for takamul")'],
          { timeout: 120_000 },
          (err, stdout) => {
            this.nativePickInFlight = false;
            res.writeHead(200, { 'content-type': 'application/json' });
            if (err || !stdout.trim()) {
              res.end(JSON.stringify({ canceled: true }));
              return;
            }
            res.end(JSON.stringify({ path: stdout.trim().replace(/\/$/, '') }));
          },
        );
        req.on('close', () => child.kill());
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/overview') {
        const sessions = this.overview?.sessions() ?? [];
        const byThread = new Map<string, SessionSnapshot[]>();
        for (const s of sessions) {
          const list = byThread.get(s.threadKey) ?? [];
          list.push(s);
          byThread.set(s.threadKey, list);
        }
        const threads = this.store.listActive().map((t) => {
          const key = `web:${t.id}`;
          const live = byThread.get(key) ?? [];
          const last = t.entries[t.entries.length - 1];
          const running = live.some((s) => s.state === 'running');
          const stalled = live.some((s) => s.stalled);
          const waiting = live.some(
            (s) => s.state === 'waiting' || s.queuedMessages > 0,
          );
          const unseen = t.lastActivity > (this.acked.get(t.id) ?? 0);
          const hold =
            !running && !waiting && unseen && live.some((s) => s.awaitingReply);
          return {
            id: t.id,
            name: t.name,
            createdAt: t.createdAt,
            lastActivity: t.lastActivity,
            preview: last ? stripHtml(last.html).slice(0, 120) : '',
            agents: [...new Set(live.map((s) => s.agent))],
            costUsd: live.reduce((a, s) => a + s.costUsd, 0),
            state: running ? 'running' : waiting ? 'waiting' : hold ? 'hold' : 'done',
            stalled,
          };
        });
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(
          JSON.stringify({
            uptimeMs: this.overview?.uptimeMs() ?? 0,
            platforms: this.overview?.platforms() ?? ['web'],
            maxConcurrent: this.overview?.maxConcurrent() ?? 0,
            stats: this.overview?.stats() ?? { spendUsd: 0, turnsCompleted: 0 },
            agents: this.agents,
            sessions,
            threads,
          }),
        );
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/history') {
        const thread = url.searchParams.get('thread') ?? 'default';
        this.acked.set(thread, Date.now()); // opening a thread acknowledges it
        const t = this.store.get(thread);
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(
          JSON.stringify({
            entries: t?.entries ?? [],
            name: t?.name ?? null,
            archived: t?.archived ?? false,
          }),
        );
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/thread/rename') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          let parsed: { thread?: string; name?: string };
          try {
            parsed = JSON.parse(body);
          } catch {
            res.writeHead(400).end('bad json');
            return;
          }
          if (!parsed.thread || !this.store.rename(parsed.thread, parsed.name ?? '')) {
            res.writeHead(400).end('unknown thread or empty name');
            return;
          }
          const name = this.store.get(parsed.thread)?.name ?? '';
          this.broadcast({ op: 'meta', thread: parsed.thread, name });
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ ok: true, name }));
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/thread/close') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          let parsed: { thread?: string };
          try {
            parsed = JSON.parse(body);
          } catch {
            res.writeHead(400).end('bad json');
            return;
          }
          if (!parsed.thread || !this.store.setArchived(parsed.thread, true)) {
            res.writeHead(400).end('unknown thread');
            return;
          }
          // Nothing keeps running in a closed thread: route a bare "stop"
          // through the normal path (halts every agent in the thread).
          const ref: WebThreadRef = { platform: 'web', thread: parsed.thread };
          this.handler?.({
            platform: 'web',
            threadKey: `web:${parsed.thread}`,
            threadRef: ref,
            userId: 'local',
            channelId: 'web',
            text: 'stop',
            kind: 'dm',
          });
          this.broadcast({ op: 'meta', thread: parsed.thread, archived: true });
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end('{"ok":true}');
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/message') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          let parsed: {
            thread?: string;
            text?: string;
            agent?: string;
            project?: string;
            projectPath?: string;
          };
          try {
            parsed = JSON.parse(body);
          } catch {
            res.writeHead(400).end('bad json');
            return;
          }
          const thread = (parsed.thread ?? 'default').replace(/[^a-zA-Z0-9_-]/g, '');
          const text = (parsed.text ?? '').trim();
          if (!text) {
            res.writeHead(400).end('empty message');
            return;
          }
          // A project is accepted only as a discovered name, never a raw
          // path from the client; the ACL re-validates the resolved path.
          let cwd: string | undefined;
          if (parsed.project) {
            cwd = this.projects?.resolveName(parsed.project);
            if (!cwd) {
              res.writeHead(400).end('unknown project');
              return;
            }
          } else if (parsed.projectPath) {
            // A raw path is honored only when it already passed through a
            // grant (or lies inside the configured roots) — fail closed.
            const r = resolveWorkdir(parsed.projectPath, this.roots);
            if (!r.ok) {
              res.writeHead(400).end('folder not granted');
              return;
            }
            cwd = r.path;
          }

          const entry = {
            id: this.store.allocateEntryId(),
            role: 'user' as const,
            html: toTelegramHtml(text),
            ts: Date.now(),
          };
          this.store.append(thread, entry);
          this.broadcast({ op: 'post', thread, ...entry });

          const ref: WebThreadRef = { platform: 'web', thread };
          handler({
            platform: 'web',
            threadKey: `web:${thread}`,
            threadRef: ref,
            userId: 'local',
            channelId: 'web',
            text,
            kind: 'dm',
            ...(parsed.agent ? { agent: parsed.agent } : {}),
            ...(cwd ? { cwd } : {}),
          });
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end('{"ok":true}');
        });
        return;
      }

      res.writeHead(404).end('not found');
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.config.port, this.config.host, resolve);
    });
  }

  async stop(): Promise<void> {
    for (const c of this.clients) c.end();
    this.clients.clear();
    this.store.flush();
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  async post(ref: ThreadRef, text: string): Promise<MessageHandle> {
    const r = ref as WebThreadRef;
    const entry = {
      id: this.store.allocateEntryId(),
      role: 'bot' as const,
      html: text,
      ts: Date.now(),
    };
    this.store.append(r.thread, entry);
    this.broadcast({ op: 'post', thread: r.thread, ...entry });
    const handle: WebHandle = { platform: 'web', id: entry.id, thread: r.thread };
    return handle;
  }

  async edit(handle: MessageHandle, text: string): Promise<void> {
    const h = handle as WebHandle;
    this.store.edit(h.thread, h.id, text);
    this.broadcast({ op: 'edit', thread: h.thread, id: h.id, role: 'bot', html: text });
  }

  format(markdown: string): string {
    // The Telegram converter already produces escaped, minimal HTML — exactly
    // what the page needs for innerHTML.
    return toTelegramHtml(markdown);
  }

  private broadcast(payload: Record<string, unknown>): void {
    const frame = `data: ${JSON.stringify(payload)}\n\n`;
    for (const c of this.clients) c.write(frame);
  }
}
