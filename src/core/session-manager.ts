import type { AgentConfig, AgentsConfig } from '../config/schema.js';
import { resolveWorkdir } from '../config/loader.js';
import { StreamRenderer } from '../render/stream-renderer.js';
import { routeAgent } from './agents.js';
import { ProjectIndex } from './projects.js';
import type { ActivityStore } from './activity-store.js';
import type { SessionStore } from './session-store.js';
import { defaultWorktreeRoot, ensureWorktree } from './worktrees.js';
import { expandHome } from '../config/loader.js';
import { resolve as resolvePath, sep } from 'node:path';
import type {
  AgentRunner,
  IncomingMessage,
  PlatformConnector,
  RunStats,
  SessionSnapshot,
  ThreadRef,
} from './types.js';

interface SessionState {
  /** `${threadKey}#${agent}` */
  sessionKey: string;
  threadKey: string;
  threadRef: ThreadRef;
  agent: string;
  cwd: string;
  status: 'idle' | 'running' | 'waiting';
  queue: IncomingMessage[];
  claudeSessionId?: string;
  lastActivity: number;
  abort?: AbortController;
  renderer?: StreamRenderer;
  awaitingReply: boolean;
  costUsd: number;
  turns: number;
  /** Original repo when cwd was swapped for a per-session worktree. */
  repoCwd?: string;
  worktreeChecked?: boolean;
}

interface Logger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
  debug(obj: unknown, msg?: string): void;
}

const STOP_COMMANDS = new Set(['stop', '/stop']);

/**
 * A running turn silent for this long is treated as possibly stalled — long
 * enough to clear normal model thinking and tool latency, short enough to
 * notice a session wedged on a foreground process. Mirrors botmux's
 * busy-stable-screen idea without a screen sampler.
 */
const STALL_AFTER_MS = 90_000;

export interface SessionManagerExtras {
  /** Unix socket path exposed to sessions for `takamul send`. */
  socketPath?: string;
  /** Absolute path of the running CLI entry, exposed as TAKAMUL_CLI. */
  cliPath?: string;
  /** Durable turn ledger for the dashboard's activity feed. */
  activity?: ActivityStore;
}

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
  private agentSends = new Map<string, number[]>();
  private readonly projects: ProjectIndex;
  private totalSpend = 0;
  private totalTurns = 0;
  private agentRunning = new Map<string, number>();
  private agentWaiters = new Map<string, Array<() => void>>();

  constructor(
    private readonly agentConfig: AgentConfig,
    private readonly agents: AgentsConfig,
    private readonly runners: Map<string, AgentRunner>,
    private readonly connectors: Map<string, PlatformConnector>,
    private readonly store: SessionStore,
    private readonly log: Logger,
    private readonly resolveCwd: (msg: IncomingMessage) => string,
    private readonly extras: SessionManagerExtras = {},
  ) {
    this.semaphore = new Semaphore(agentConfig.maxConcurrentSessions);
    this.agentNames = Object.keys(agents);
    this.projects = new ProjectIndex(
      agentConfig.allowedWorkdirs,
      30_000,
      agentConfig.worktrees ? [agentConfig.worktreeRoot ?? defaultWorktreeRoot()] : [],
    );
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

    const cd = /^\/(?:cd|repo)\s+(.+)$/i.exec(msg.text.trim());
    if (cd) {
      this.changeDirectory(msg, connector, cd[1]!.trim());
      return;
    }

    // Bare /cd, /repo, or /projects lists the choices — the chat equivalent of
    // the web project picker.
    if (/^\/(?:projects|cd|repo)\s*$/i.test(msg.text.trim())) {
      this.postProjects(msg, connector);
      return;
    }

    if (rawText === '/help') {
      this.postHelp(msg, connector);
      return;
    }

    if (rawText === '/status') {
      this.postStatus(msg, connector);
      return;
    }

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
      // Agents in one thread share its working directory; inherit from a
      // sibling session when one exists (also what makes agent-to-agent
      // handoffs work without re-running ACL cwd resolution).
      const sibling = this.threadSessions(msg.threadKey)[0];
      let cwd = sibling?.cwd ?? this.pendingCwd.get(msg.threadKey);
      if (!cwd) {
        try {
          cwd = this.resolveCwd(msg);
        } catch {
          void connector
            .post(
              msg.threadRef,
              connector.format(
                '📁 No project selected yet — send `/projects` to see the list, then `/cd <name>` to pick one (or pick it in the web header).',
              ),
            )
            .catch((err: Error) => this.log.warn({ err: err.message }, 'cwd notice failed'));
          return;
        }
      }
      session = {
        sessionKey,
        threadKey: msg.threadKey,
        threadRef: msg.threadRef,
        agent,
        cwd,
        status: 'idle',
        queue: [],
        claudeSessionId: this.store.get(sessionKey)?.claudeSessionId,
        lastActivity: Date.now(),
        awaitingReply: false,
        costUsd: 0,
        turns: 0,
      };
      this.sessions.set(sessionKey, session);
    }
    session.threadRef = msg.threadRef;
    session.lastActivity = Date.now();
    // A human (or another agent) spoke: the thread no longer waits on them.
    for (const s of this.threadSessions(msg.threadKey)) s.awaitingReply = false;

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
   * In-thread `/cd <path-or-project-name>` (alias `/repo`): switch the
   * thread's working directory, botmux-style. Only while no turn is running;
   * validated against allowedWorkdirs (fail closed).
   */
  private changeDirectory(
    msg: IncomingMessage,
    connector: PlatformConnector,
    target: string,
  ): void {
    const reply = (text: string) =>
      void connector
        .post(msg.threadRef, connector.format(text))
        .catch((err: Error) => this.log.warn({ err: err.message }, 'cd reply failed'));

    const sessions = this.threadSessions(msg.threadKey);
    if (sessions.some((s) => s.status !== 'idle')) {
      reply('⚠ A task is still running in this thread — `stop` it first, then `/cd`.');
      return;
    }

    const byName = this.projects.resolveName(target);
    const resolved = resolveWorkdir(byName ?? target, this.agentConfig.allowedWorkdirs);
    if (!resolved.ok) {
      const names = this.projects.list().map((p) => p.name).join(', ') || 'none found';
      reply(`✗ ${resolved.reason}\nKnown projects: ${names}`);
      return;
    }

    for (const s of sessions) {
      s.cwd = resolved.path;
      if (s.claudeSessionId) this.store.set(s.sessionKey, s.claudeSessionId, resolved.path);
    }
    if (sessions.length === 0) {
      // Remember the choice for the sessions this thread will create.
      this.pendingCwd.set(msg.threadKey, resolved.path);
    }
    reply(`📁 Working directory for this thread is now \`${resolved.path}\``);
  }

  private pendingCwd = new Map<string, string>();

  /** In-thread `/help`: list the thread commands and the configured agents. */
  private postHelp(msg: IncomingMessage, connector: PlatformConnector): void {
    const help = [
      '🛟 In-thread commands:',
      '• `stop` — halt every agent in this thread (`<agent>: stop` halts just one)',
      '• `/projects` — list projects you can work on (then `/cd <name>` to pick)',
      "• `/cd <path-or-project-name>` — switch this thread's working directory",
      '• `/repo <name>` — alias for `/cd`',
      '• `/status` — show this thread and overall activity',
      '• `/help` — show this message',
      `Agents: ${this.agentNames.join(', ')}`,
    ].join('\n');
    void connector
      .post(msg.threadRef, connector.format(help))
      .catch((err: Error) => this.log.warn({ err: err.message }, 'help reply failed'));
  }

  private postProjects(msg: IncomingMessage, connector: PlatformConnector): void {
    const projects = this.projects.list();
    const here = this.threadSessions(msg.threadKey)[0]?.cwd ?? this.pendingCwd.get(msg.threadKey);
    const lines = ['📁 Projects you can switch to:'];
    if (projects.length === 0) {
      lines.push('(none discovered — check the daemon\'s allowed folders)');
    } else {
      for (const p of projects.slice(0, 30)) {
        lines.push(`• \`${p.name}\`${here && p.path === here ? '  ← current' : ''}`);
      }
    }
    lines.push('Send `/cd <name>` to pick one.');
    void connector
      .post(msg.threadRef, connector.format(lines.join('\n')))
      .catch((err: Error) => this.log.warn({ err: err.message }, 'projects reply failed'));
  }

  private postStatus(msg: IncomingMessage, connector: PlatformConnector): void {
    const here = this.threadSessions(msg.threadKey);
    const active = [...this.sessions.values()].filter((s) => s.status !== 'idle').length;
    const lines =
      here.length === 0
        ? ['📊 No session in this thread yet.']
        : [
            '📊 This thread:',
            ...here.map(
              (s) =>
                `• ${s.agent} — ${s.status}${s.queue.length ? ` (${s.queue.length} queued)` : ''}, ` +
                `${s.turns} turn${s.turns === 1 ? '' : 's'}, $${s.costUsd.toFixed(2)}`,
            ),
          ];
    lines.push(
      `Overall: ${active} running · ${this.totalTurns} turns · $${this.totalSpend.toFixed(2)} since start`,
    );
    const health = [...this.connectors.entries()]
      .map(([p, c]) => ({ p, h: c.health?.() }))
      .filter((x) => x.h)
      .map((x) => `${x.p}:${x.h!.state}`);
    if (health.length > 0) lines.push(`Bridges: ${health.join(' · ')}`);
    void connector
      .post(msg.threadRef, connector.format(lines.join('\n')))
      .catch((err: Error) => this.log.warn({ err: err.message }, 'status reply failed'));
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

    // Durable record of this turn for the dashboard's activity feed: who asked
    // for what, which tools ran, and how it ended. Cleared once settled so the
    // abort path in `finally` does not double-settle it.
    let turn = this.extras.activity?.startTurn({
      threadKey: session.threadKey,
      agent: session.agent,
      author: msg.authorName ?? msg.userId,
      prompt,
    });

    session.status = 'waiting';
    await this.acquireAgentSlot(session.agent, def.maxConcurrent, () =>
      void connector
        .post(
          msg.threadRef,
          `⏳ ${session.agent} is at its concurrency limit (${def.maxConcurrent}) — queued…`,
        )
        .catch((err: Error) => this.log.warn({ err: err.message }, 'cap notice failed')),
    );
    if (!this.semaphore.hasFreeSlot) {
      void connector
        .post(msg.threadRef, `⏳ ${session.agent} is waiting for a free session slot…`)
        .catch((err: Error) => this.log.warn({ err: err.message }, 'wait notice failed'));
    }
    await this.semaphore.acquire();
    if (this.stopping) {
      this.semaphore.release();
      this.releaseAgentSlot(session.agent);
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

    const others = this.agentNames.filter((n) => n !== session.agent);
    const roster = others
      .map((n) => {
        const d = this.agents[n];
        const parts = [d?.description, d?.model ?? d?.runner].filter(Boolean);
        return `  - ${n}${parts.length ? ` (${parts.join(' · ')})` : ''}`;
      })
      .join('\n');
    const sendHint =
      `You are "${session.agent}", a takamul chat agent` +
      (others.length ? ` working alongside other agents:\n${roster}\n` : '. ') +
      'To post a short note into the chat thread, or to hand work to another agent, run:\n' +
      '  node "$TAKAMUL_CLI" send "<message>"\n' +
      'A message starting with "@<agent-name> " triggers that agent in this thread, e.g.\n' +
      '  node "$TAKAMUL_CLI" send "@reviewer please review the uncommitted diff"\n' +
      'Hand off only when the user\'s request calls for it. Your own final reply is posted to the thread automatically — never use send for it.' +
      (def.orchestrator
        ? `\nYou are the ORCHESTRATOR: for multi-part tasks, break the work into clear sub-tasks and delegate each to the best-suited agent with send "@<agent> <sub-task>". IMPORTANT: your turn ends when you finish — you are only triggered again by a new mention — so always instruct each delegate to send their result back to you (tell them: reply via send "@${session.agent} <your result>"). When results come back, combine them, track what is outstanding, and summarize. Prefer delegating specialist work over doing it yourself.`
        : '');

    // Worktree isolation: swap the session onto its own branch/worktree the
    // first time it runs (or reattach to it on resume).
    if (this.agentConfig.worktrees && !session.worktreeChecked) {
      session.worktreeChecked = true;
      const root = resolvePath(
        expandHome(this.agentConfig.worktreeRoot ?? defaultWorktreeRoot()),
      );
      if (!session.cwd.startsWith(root + sep)) {
        const slug = session.sessionKey.replace(/[^a-zA-Z0-9_-]+/g, '-');
        const wt = await ensureWorktree(session.cwd, root, slug);
        if (wt.ok) {
          session.repoCwd = session.cwd;
          session.cwd = wt.path;
          this.log.info(
            { sessionKey: session.sessionKey, worktree: wt.path, branch: wt.branch },
            'session attached to worktree',
          );
        } else {
          this.log.warn(
            { sessionKey: session.sessionKey, err: wt.error },
            'worktree setup failed; using the repo directly',
          );
          void connector
            .post(
              msg.threadRef,
              connector.format(
                `⚠ Worktree setup failed (${wt.error}) — working directly in the repo.`,
              ),
            )
            .catch(() => undefined);
        }
      }
    }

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
        systemPromptAppend: sendHint,
        env: {
          TAKAMUL_THREAD_KEY: session.threadKey,
          TAKAMUL_AGENT: session.agent,
          ...(this.extras.socketPath ? { TAKAMUL_SOCKET: this.extras.socketPath } : {}),
          ...(this.extras.cliPath ? { TAKAMUL_CLI: this.extras.cliPath } : {}),
        },
        abort: abort.signal,
      });
      for await (const ev of events) {
        // Every streamed event is a sign of life; lastActivity doubles as the
        // "last output" clock the stall watchdog reads during a running turn.
        session.lastActivity = Date.now();
        if (ev.type === 'session') {
          session.claudeSessionId = ev.sessionId;
          this.store.set(session.sessionKey, ev.sessionId, session.cwd);
        }
        if (ev.type === 'tool' && turn) {
          this.extras.activity?.addTool(turn.id, ev.summary);
        }
        if (ev.type === 'result') {
          session.turns += 1;
          session.costUsd += ev.costUsd ?? 0;
          session.awaitingReply = true;
          this.totalTurns += 1;
          this.totalSpend += ev.costUsd ?? 0;
          if (turn) {
            this.extras.activity?.finishTurn(turn.id, {
              ok: ev.ok,
              durationMs: ev.durationMs,
              costUsd: ev.costUsd,
              error: ev.error,
            });
            turn = undefined; // a turn settles once
          }
        }
        await renderer.onEvent(ev);
      }
    } catch (err) {
      this.log.error(
        { err: (err as Error).message, sessionKey: session.sessionKey },
        'agent turn failed',
      );
      if (turn) {
        this.extras.activity?.finishTurn(turn.id, { ok: false, error: (err as Error).message });
      }
      await renderer
        .interrupt(`✗ ${(err as Error).message}`)
        .catch(() => undefined);
    } finally {
      // An aborted turn (stop) never produces a result event; settle it here.
      if (turn) {
        this.extras.activity?.finishTurn(turn.id, { ok: false, error: 'interrupted' });
      }
      this.semaphore.release();
      this.releaseAgentSlot(session.agent);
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

  /**
   * An agent (via `takamul send` inside its session) posts into its thread.
   * The note is always shown; a leading "@<agent>" mention additionally
   * triggers that agent — botmux semantics: no mention, no trigger.
   */
  async agentSend(
    threadKey: string,
    from: string,
    text: string,
  ): Promise<{ ok: boolean; error?: string }> {
    if (this.stopping) return { ok: false, error: 'daemon is shutting down' };
    const anchor = this.threadSessions(threadKey)[0];
    if (!anchor) return { ok: false, error: `no active thread ${threadKey}` };
    const platform = threadKey.split(':', 1)[0]!;
    const connector = this.connectors.get(platform);
    if (!connector) return { ok: false, error: `no connector for platform ${platform}` };

    const now = Date.now();
    const recent = (this.agentSends.get(threadKey) ?? []).filter((t) => now - t < 3600_000);
    if (recent.length >= this.agentConfig.maxHandoffsPerHour) {
      return { ok: false, error: 'agent send rate limit reached for this thread' };
    }
    recent.push(now);
    this.agentSends.set(threadKey, recent);

    try {
      await connector.post(anchor.threadRef, connector.format(`**${from}:** ${text}`));
    } catch (err) {
      return { ok: false, error: `post failed: ${(err as Error).message}` };
    }

    const routed = routeAgent(text, this.agentNames);
    const hadMention = routed.text !== text;
    if (hadMention && routed.agent !== from) {
      this.handle({
        threadKey,
        threadRef: anchor.threadRef,
        platform,
        userId: `agent:${from}`,
        channelId: '',
        text: routed.text,
        kind: 'mention',
        agent: routed.agent,
      });
    }
    this.log.info({ threadKey, from, triggered: hadMention ? routed.agent : null }, 'agent send');
    return { ok: true };
  }

  /** FIFO per-agent concurrency gate (separate from the global semaphore). */
  private async acquireAgentSlot(
    agent: string,
    cap: number | undefined,
    onWait: () => void,
  ): Promise<void> {
    if (cap !== undefined) {
      let notified = false;
      while ((this.agentRunning.get(agent) ?? 0) >= cap) {
        if (!notified) {
          notified = true;
          onWait();
        }
        await new Promise<void>((resolve) => {
          const w = this.agentWaiters.get(agent) ?? [];
          w.push(resolve);
          this.agentWaiters.set(agent, w);
        });
      }
    }
    this.agentRunning.set(agent, (this.agentRunning.get(agent) ?? 0) + 1);
  }

  private releaseAgentSlot(agent: string): void {
    this.agentRunning.set(agent, Math.max(0, (this.agentRunning.get(agent) ?? 0) - 1));
    this.agentWaiters.get(agent)?.shift()?.();
  }

  snapshot(): SessionSnapshot[] {
    const now = Date.now();
    return [...this.sessions.values()].map((s) => {
      const idleMs = now - s.lastActivity;
      return {
        threadKey: s.threadKey,
        agent: s.agent,
        cwd: s.cwd,
        state: s.status === 'idle' ? 'idle' : s.status === 'waiting' ? 'waiting' : 'running',
        claudeSessionId: s.claudeSessionId,
        idleMs,
        // A running turn that has produced no output for a while is probably
        // blocked on a foreground command (e.g. a dev server); flag it so the
        // queue backing up behind it is visible rather than silent.
        stalled: s.status === 'running' && idleMs > STALL_AFTER_MS,
        queuedMessages: s.queue.length,
        awaitingReply: s.awaitingReply,
        costUsd: s.costUsd,
        turns: s.turns,
        repoCwd: s.repoCwd,
      };
    });
  }

  stats(): RunStats {
    return { spendUsd: this.totalSpend, turnsCompleted: this.totalTurns };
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
