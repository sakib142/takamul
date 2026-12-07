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
import { toTelegramHtml } from '../render/markdown.js';
import type { ProjectIndex } from '../core/projects.js';
import { stripHtml, WebThreadStore } from './web-threads.js';
import { PAGE_HTML } from './web-page.js';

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
  /** Thread -> when the user last opened it; a finished turn only "holds" until seen. */
  private acked = new Map<string, number>();

  constructor(
    private readonly config: WebConfig,
    private readonly agents: AgentInfo[] = [],
    private readonly projects?: ProjectIndex,
    private readonly store: WebThreadStore = new WebThreadStore(),
  ) {}

  setOverviewProvider(p: OverviewProvider): void {
    this.overview = p;
  }

  async start(handler: (msg: ChatMessage) => void): Promise<void> {
    this.server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');

      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(PAGE_HTML);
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
          }),
        );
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
        const threads = this.store.list().map((t) => {
          const key = `web:${t.id}`;
          const live = byThread.get(key) ?? [];
          const last = t.entries[t.entries.length - 1];
          const running = live.some((s) => s.state === 'running');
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
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify(this.store.get(thread)?.entries ?? []));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/message') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          let parsed: { thread?: string; text?: string; agent?: string; project?: string };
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
      this.server!.listen(this.config.port, '127.0.0.1', resolve);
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
    this.broadcast({ op: 'edit', thread: h.thread, id: h.id, html: text });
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
