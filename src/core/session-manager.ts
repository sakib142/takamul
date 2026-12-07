import type { AgentConfig, AgentsConfig } from '../config/schema.js';
import { StreamRenderer } from '../render/stream-renderer.js';
import { routeAgent } from './agents.js';
import type { SessionStore } from './session-store.js';
import type {
  AgentRunner,
  IncomingMessage,
  PlatformConnector,
  SessionSnapshot,
} from './types.js';

interface SessionState {
  /** `${threadKey}#${agent}` */
  sessionKey: string;
  threadKey: string;
  agent: string;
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
 * Maps (thread, agent) pairs to agent sessions: named agents run in parallel
 * inside one thread, each with one in-flight turn, queued follow-ups, a
 * global concurrency cap, idle eviction, and durable session ids for resume.
 */
export class SessionManager {
  private sessions = new Map<string, SessionState>();
  private semaphore: Semaphore;
  private gcTimer: ReturnType<typeof setInterval> | null = null;
  private stopping = false;
  private readonly agentNames: string[];

  constructor(
    private readonly agentConfig: AgentConfig,
    private readonly agents: AgentsConfig,
    private readonly runners: Map<string, AgentRunner>,
    private readonly connectors: Map<string, PlatformConnector>,
    private readonly store: SessionStore,
    private readonly log: Logger,
    private readonly resolveCwd: (msg: IncomingMessage) => string,
  ) {
    this.semaphore = new Semaphore(agentConfig.maxConcurrentSessions);
    this.agentNames = Object.keys(agents);
  }

  startIdleGc(): void {
    const idleMs = this.agentConfig.idleTimeoutMinutes * 60_000;
    this.gcTimer = setInterval(() => {
      const now = Date.now();
      for (const [key, s] of this.sessions) {
        if (s.status === 'idle' && now - s.lastActivity > idleMs) {
          this.sessions.delete(key); // claudeSessionId stays in the store for resume
          this.log.debug({ sessionKey: key }, 'evicted idle session state');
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

    const rawText = msg.text.trim().toLowerCase();
    const routed = routeAgent(msg.text, this.agentNames, msg.agent);

    if (STOP_COMMANDS.has(rawText)) {
      // Bare "stop" halts every agent in the thread.
      this.stopSessions(this.threadSessions(msg.threadKey), connector, msg);
      return;
    }
    if (STOP_COMMANDS.has(routed.text.trim().toLowerCase())) {
      // "name: stop" halts only that agent's session.
      const s = this.sessions.get(`${msg.threadKey}#${routed.agent}`);
      this.stopSessions(s ? [s] : [], connector, msg);
      return;
    }

    const agent = this.pickAgentForMessage(msg, routed.agent, msg.agent !== undefined || routed.text !== msg.text);
    const sessionKey = `${msg.threadKey}#${agent}`;

    let session = this.sessions.get(sessionKey);
    if (!session && msg.kind === 'reply' && !this.hasAnySession(msg.threadKey)) {
      // An unaddressed thread reply with no session behind it is not for us.
      return;
    }
    if (!session) {
      session = {
        sessionKey,
        threadKey: msg.threadKey,
        agent,
        cwd: this.resolveCwd(msg),
        status: 'idle',
        queue: [],
        claudeSessionId: this.store.get(sessionKey)?.claudeSessionId,
        lastActivity: Date.now(),
      };
      this.sessions.set(sessionKey, session);
    }
    session.lastActivity = Date.now();

    if (session.status !== 'idle') {
      session.queue.push({ ...msg, text: routed.text });
      void connector
        .post(msg.threadRef, `⏳ queued for ${agent} — will run after the current task`)
        .catch((err: Error) => this.log.warn({ err: err.message }, 'queue notice failed'));
      return;
    }

    void this.runTurn(session, connector, msg, routed.text);
  }

  /**
   * An unaddressed message goes to the default agent — unless another agent
   * is the only one (or the most recently active one) holding a session in
   * this thread, which is who a bare reply is naturally aimed at.
   */
  private pickAgentForMessage(
    msg: IncomingMessage,
    routedAgent: string,
    wasExplicit: boolean,
  ): string {
    if (wasExplicit || this.agentNames.length === 1) return routedAgent;
    const inThread = this.threadSessions(msg.threadKey);
    if (inThread.length === 0) return routedAgent;
    if (inThread.some((s) => s.agent === routedAgent)) return routedAgent;
    const mostRecent = inThread.reduce((a, b) => (a.lastActivity >= b.lastActivity ? a : b));
    return mostRecent.agent;
  }

  private threadSessions(threadKey: string): SessionState[] {
    return [...this.sessions.values()].filter((s) => s.threadKey === threadKey);
  }

  private hasAnySession(threadKey: string): boolean {
    if (this.threadSessions(threadKey).length > 0) return true;
    return this.agentNames.some((a) => this.store.get(`${threadKey}#${a}`));
  }

  private stopSessions(
    sessions: SessionState[],
    connector: PlatformConnector,
    msg: IncomingMessage,
  ): void {
    const running = sessions.filter((s) => s.status !== 'idle');
    for (const s of sessions) s.queue = [];
    if (running.length === 0) return; // nothing to stop; stay silent
    for (const s of running) s.abort?.abort();
    const names = running.map((s) => s.agent).join(', ');
    void connector
      .post(msg.threadRef, `🛑 stopping ${names}…`)
      .catch((err: Error) => this.log.warn({ err: err.message }, 'stop notice failed'));
  }

  private async runTurn(
    session: SessionState,
    connector: PlatformConnector,
    msg: IncomingMessage,
    prompt: string,
  ): Promise<void> {
    const def = this.agents[session.agent];
    const runner = def ? this.runners.get(def.runner) : undefined;
    if (!def || !runner) {
      this.log.error({ agent: session.agent }, 'no runner for agent');
      return;
    }

    session.status = 'waiting';
    if (!this.semaphore.hasFreeSlot) {
      void connector
        .post(msg.threadRef, `⏳ ${session.agent} is waiting for a free session slot…`)
        .catch((err: Error) => this.log.warn({ err: err.message }, 'wait notice failed'));
    }
    await this.semaphore.acquire();
    if (this.stopping) {
      this.semaphore.release();
      session.status = 'idle';
      return;
    }

    session.status = 'running';
    session.lastActivity = Date.now();
    const abort = new AbortController();
    session.abort = abort;
    const label = this.agentNames.length > 1 ? session.agent : undefined;
    const renderer = new StreamRenderer(
      connector,
      msg.threadRef,
      (err) => this.log.warn({ err: err.message, sessionKey: session.sessionKey }, 'render error'),
      label,
    );
    session.renderer = renderer;

    this.log.info(
      {
        sessionKey: session.sessionKey,
        cwd: session.cwd,
        resume: session.claudeSessionId,
        model: def.model,
      },
      'starting agent turn',
    );

    try {
      await renderer.start();
      const events = runner.run({
        prompt,
        cwd: session.cwd,
        resumeSessionId: session.claudeSessionId,
        permissionMode: this.agentConfig.permissionMode,
        allowDangerous: this.agentConfig.dangerouslyAllowAll,
        model: def.model,
        allowedTools: this.agentConfig.allowedTools,
        abort: abort.signal,
      });
      for await (const ev of events) {
        if (ev.type === 'session') {
          session.claudeSessionId = ev.sessionId;
          this.store.set(session.sessionKey, ev.sessionId, session.cwd);
        }
        await renderer.onEvent(ev);
      }
    } catch (err) {
      this.log.error(
        { err: (err as Error).message, sessionKey: session.sessionKey },
        'agent turn failed',
      );
      await renderer
        .interrupt(`✗ ${(err as Error).message}`)
        .catch(() => undefined);
    } finally {
      this.semaphore.release();
      session.status = 'idle';
      session.abort = undefined;
      session.renderer = undefined;
      session.lastActivity = Date.now();
    }

    // Drain anything that queued up during the turn as one follow-up prompt.
    if (session.queue.length > 0 && !this.stopping) {
      const queued = session.queue;
      session.queue = [];
      const combined = queued.map((m) => m.text).join('\n\n');
      const last = queued[queued.length - 1]!;
      void this.runTurn(session, connector, last, combined);
    }
  }

  snapshot(): SessionSnapshot[] {
    const now = Date.now();
    return [...this.sessions.values()].map((s) => ({
      threadKey: s.threadKey,
      agent: s.agent,
      cwd: s.cwd,
      state: s.status === 'idle' ? 'idle' : s.status === 'waiting' ? 'waiting' : 'running',
      claudeSessionId: s.claudeSessionId,
      idleMs: now - s.lastActivity,
      queuedMessages: s.queue.length,
    }));
  }

  /** Abort all running turns and mark their messages interrupted. */
  async shutdown(): Promise<void> {
    this.stopping = true;
    if (this.gcTimer) clearInterval(this.gcTimer);
    const running = [...this.sessions.values()].filter((s) => s.status === 'running');
    for (const s of running) s.abort?.abort();
    await Promise.allSettled(
      running.map((s) => s.renderer?.interrupt('⚠ daemon shutting down')),
    );
  }
}
