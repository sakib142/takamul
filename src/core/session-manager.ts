import type { AgentConfig } from '../config/schema.js';
import { StreamRenderer } from '../render/stream-renderer.js';
import type { SessionStore } from './session-store.js';
import type {
  AgentRunner,
  IncomingMessage,
  PlatformConnector,
  SessionSnapshot,
} from './types.js';

interface ThreadState {
  threadKey: string;
  cwd: string;
  status: 'idle' | 'running' | 'waiting';
  queue: IncomingMessage[];
  claudeSessionId?: string;
  lastActivity: number;
  abort?: AbortController;
  renderer?: StreamRenderer;
}

interface Logger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
  debug(obj: unknown, msg?: string): void;
}

const STOP_COMMANDS = new Set(['stop', '/stop']);

/** FIFO counting semaphore for the global concurrent-session cap. */
class Semaphore {
  private inUse = 0;
  private waiters: Array<() => void> = [];

  constructor(private readonly max: number) {}

  get hasFreeSlot(): boolean {
    return this.inUse < this.max;
  }

  async acquire(): Promise<void> {
    if (this.inUse < this.max) {
      this.inUse++;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.inUse++;
  }

  release(): void {
    this.inUse--;
    this.waiters.shift()?.();
  }
}

/**
 * Maps chat threads to agent sessions: one in-flight turn per thread, queued
 * follow-ups, a global concurrency cap, idle eviction, and durable session ids
 * for resume.
 */
export class SessionManager {
  private threads = new Map<string, ThreadState>();
  private semaphore: Semaphore;
  private gcTimer: ReturnType<typeof setInterval> | null = null;
  private stopping = false;

  constructor(
    private readonly agentConfig: AgentConfig,
    private readonly runner: AgentRunner,
    private readonly connectors: Map<string, PlatformConnector>,
    private readonly store: SessionStore,
    private readonly log: Logger,
    private readonly resolveCwd: (msg: IncomingMessage) => string,
  ) {
    this.semaphore = new Semaphore(agentConfig.maxConcurrentSessions);
  }

  startIdleGc(): void {
    const idleMs = this.agentConfig.idleTimeoutMinutes * 60_000;
    this.gcTimer = setInterval(() => {
      const now = Date.now();
      for (const [key, t] of this.threads) {
        if (t.status === 'idle' && now - t.lastActivity > idleMs) {
          this.threads.delete(key); // claudeSessionId stays in the store for resume
          this.log.debug({ threadKey: key }, 'evicted idle thread state');
        }
      }
    }, 60_000);
    this.gcTimer.unref?.();
  }

  /** Entry point for every ACL-approved message. */
  handle(msg: IncomingMessage): void {
    if (this.stopping) return;
    const connector = this.connectors.get(msg.platform);
    if (!connector) return;

    let thread = this.threads.get(msg.threadKey);
    if (!thread && msg.kind === 'reply' && !this.store.get(msg.threadKey)) {
      // An unaddressed thread reply with no session behind it is not for us.
      return;
    }
    if (!thread) {
      thread = {
        threadKey: msg.threadKey,
        cwd: this.resolveCwd(msg),
        status: 'idle',
        queue: [],
        claudeSessionId: this.store.get(msg.threadKey)?.claudeSessionId,
        lastActivity: Date.now(),
      };
      this.threads.set(msg.threadKey, thread);
    }
    thread.lastActivity = Date.now();

    const trimmed = msg.text.trim().toLowerCase();
    if (STOP_COMMANDS.has(trimmed)) {
      this.stopThread(thread, connector, msg);
      return;
    }

    if (thread.status !== 'idle') {
      thread.queue.push(msg);
      void connector
        .post(msg.threadRef, '⏳ queued — will run after the current task')
        .catch((err: Error) => this.log.warn({ err: err.message }, 'queue notice failed'));
      return;
    }

    void this.runTurn(thread, connector, msg, msg.text);
  }

  private stopThread(
    thread: ThreadState,
    connector: PlatformConnector,
    msg: IncomingMessage,
  ): void {
    thread.queue = [];
    if (thread.status === 'idle') return; // nothing to stop; stay silent
    thread.abort?.abort();
    void connector
      .post(msg.threadRef, '🛑 stopping…')
      .catch((err: Error) => this.log.warn({ err: err.message }, 'stop notice failed'));
  }

  private async runTurn(
    thread: ThreadState,
    connector: PlatformConnector,
    msg: IncomingMessage,
    prompt: string,
  ): Promise<void> {
    thread.status = 'waiting';
    if (!this.semaphore.hasFreeSlot) {
      void connector
        .post(msg.threadRef, '⏳ waiting for a free session slot…')
        .catch((err: Error) => this.log.warn({ err: err.message }, 'wait notice failed'));
    }
    await this.semaphore.acquire();
    if (this.stopping) {
      this.semaphore.release();
      thread.status = 'idle';
      return;
    }

    thread.status = 'running';
    thread.lastActivity = Date.now();
    const abort = new AbortController();
    thread.abort = abort;
    const renderer = new StreamRenderer(connector, msg.threadRef, (err) =>
      this.log.warn({ err: err.message, threadKey: thread.threadKey }, 'render error'),
    );
    thread.renderer = renderer;

    this.log.info(
      { threadKey: thread.threadKey, cwd: thread.cwd, resume: thread.claudeSessionId },
      'starting agent turn',
    );

    try {
      await renderer.start();
      const events = this.runner.run({
        prompt,
        cwd: thread.cwd,
        resumeSessionId: thread.claudeSessionId,
        permissionMode: this.agentConfig.permissionMode,
        allowDangerous: this.agentConfig.dangerouslyAllowAll,
        abort: abort.signal,
      });
      for await (const ev of events) {
        if (ev.type === 'session') {
          thread.claudeSessionId = ev.sessionId;
          this.store.set(thread.threadKey, ev.sessionId, thread.cwd);
        }
        await renderer.onEvent(ev);
      }
    } catch (err) {
      this.log.error(
        { err: (err as Error).message, threadKey: thread.threadKey },
        'agent turn failed',
      );
      await renderer
        .interrupt(`✗ ${(err as Error).message}`)
        .catch(() => undefined);
    } finally {
      this.semaphore.release();
      thread.status = 'idle';
      thread.abort = undefined;
      thread.renderer = undefined;
      thread.lastActivity = Date.now();
    }

    // Drain anything that queued up during the turn as one follow-up prompt.
    if (thread.queue.length > 0 && !this.stopping) {
      const queued = thread.queue;
      thread.queue = [];
      const combined = queued.map((m) => m.text).join('\n\n');
      const last = queued[queued.length - 1]!;
      void this.runTurn(thread, connector, last, combined);
    }
  }

  snapshot(): SessionSnapshot[] {
    const now = Date.now();
    return [...this.threads.values()].map((t) => ({
      threadKey: t.threadKey,
      cwd: t.cwd,
      state: t.status === 'idle' ? 'idle' : t.status === 'waiting' ? 'waiting' : 'running',
      claudeSessionId: t.claudeSessionId,
      idleMs: now - t.lastActivity,
      queuedMessages: t.queue.length,
    }));
  }

  /** Abort all running turns and mark their messages interrupted. */
  async shutdown(): Promise<void> {
    this.stopping = true;
    if (this.gcTimer) clearInterval(this.gcTimer);
    const running = [...this.threads.values()].filter((t) => t.status === 'running');
    for (const t of running) t.abort?.abort();
    await Promise.allSettled(
      running.map((t) => t.renderer?.interrupt('⚠ daemon shutting down')),
    );
  }
}
