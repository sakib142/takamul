import { createServer, type Server, type ServerResponse } from 'node:http';
import type { WebConfig } from '../config/schema.js';
import type {
  IncomingMessage as ChatMessage,
  MessageHandle,
  PlatformConnector,
  PlatformLimits,
  ThreadRef,
} from '../core/types.js';
import { toTelegramHtml } from '../render/markdown.js';
import type { ProjectIndex } from '../core/projects.js';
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

interface TranscriptEntry {
  id: number;
  role: 'user' | 'bot';
  html: string;
}

/**
 * Local test connector: serves a single-page chat UI on 127.0.0.1 and streams
 * post/edit events to it over SSE. Each browser-side "session" maps to one
 * thread, exercising exactly the same pipeline as the real chat platforms.
 */
export class WebConnector implements PlatformConnector {
  readonly platform = 'web';
  readonly limits: PlatformLimits = {
    // Browsers have no message cap; keep splitting out of the way locally.
    maxMessageChars: 100_000,
    minEditIntervalMs: 150,
  };

  private server: Server | null = null;
  private clients = new Set<ServerResponse>();
  private transcripts = new Map<string, TranscriptEntry[]>();
  private nextId = 1;

  constructor(
    private readonly config: WebConfig,
    private readonly agentNames: string[] = [],
    private readonly projects?: ProjectIndex,
  ) {}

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
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(this.agentNames));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/projects') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            projects: this.projects?.list() ?? [],
            default: this.config.cwd ?? null,
          }),
        );
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/history') {
        const thread = url.searchParams.get('thread') ?? 'default';
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(this.transcripts.get(thread) ?? []));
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

          const entry: TranscriptEntry = {
            id: this.nextId++,
            role: 'user',
            html: toTelegramHtml(text),
          };
          this.record(thread, entry);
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
          res.writeHead(200, { 'content-type': 'application/json' });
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
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  async post(ref: ThreadRef, text: string): Promise<MessageHandle> {
    const r = ref as WebThreadRef;
    const entry: TranscriptEntry = { id: this.nextId++, role: 'bot', html: text };
    this.record(r.thread, entry);
    this.broadcast({ op: 'post', thread: r.thread, ...entry });
    const handle: WebHandle = { platform: 'web', id: entry.id, thread: r.thread };
    return handle;
  }

  async edit(handle: MessageHandle, text: string): Promise<void> {
    const h = handle as WebHandle;
    const entries = this.transcripts.get(h.thread) ?? [];
    const entry = entries.find((e) => e.id === h.id);
    if (entry) entry.html = text;
    this.broadcast({ op: 'edit', thread: h.thread, id: h.id, html: text });
  }

  format(markdown: string): string {
    // The Telegram converter already produces escaped, minimal HTML — exactly
    // what the page needs for innerHTML.
    return toTelegramHtml(markdown);
  }

  private record(thread: string, entry: TranscriptEntry): void {
    const list = this.transcripts.get(thread) ?? [];
    list.push(entry);
    this.transcripts.set(thread, list);
  }

  private broadcast(payload: Record<string, unknown>): void {
    const frame = `data: ${JSON.stringify(payload)}\n\n`;
    for (const c of this.clients) c.write(frame);
  }
}
