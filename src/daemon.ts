import type { Server } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { Config } from './config/schema.js';
import { ClaudeCodeRunner } from './agent/claude-code-runner.js';
import { SlackConnector } from './connectors/slack.js';
import { TelegramConnector } from './connectors/telegram.js';
import { WebConnector, type ConnectorStatus, type PresenceEntry } from './connectors/web.js';
import { log } from './log.js';
import { defaultSocketPath, startIpcServer } from './status/ipc.js';
import { checkAccess } from './core/acl.js';
import { AccessStore } from './core/access-store.js';
import { ActivityStore } from './core/activity-store.js';
import { RecordingConnector } from './core/recording-connector.js';
import { decideTelegramManagement } from './core/telegram-management.js';
import { ExtraWorkdirs } from './core/extra-workdirs.js';
import { ProjectIndex } from './core/projects.js';
import { defaultWorktreeRoot } from './core/worktrees.js';
import { Scheduler } from './core/scheduler.js';
import { resolveWorkdir } from './config/loader.js';
import { SessionManager } from './core/session-manager.js';
import { SessionStore } from './core/session-store.js';
import type { DaemonStatus, IncomingMessage, PlatformConnector } from './core/types.js';

/** Composition root: wires config, connectors, the agent runner, and sessions. */
export class Daemon {
  private connectors = new Map<string, PlatformConnector>();
  private manager: SessionManager;
  private store: SessionStore;
  private statusServer: Server | null = null;
  private startedAt = Date.now();
  private scheduler: Scheduler | null = null;
  private access = new AccessStore();
  /** Durable, platform-agnostic record of every bridge's activity. */
  private activity = new ActivityStore();

  constructor(private readonly config: Config) {
    this.store = new SessionStore();
    const runner = new ClaudeCodeRunner();

    // Non-web bridges are wrapped so everything they send is recorded in the
    // shared activity store — that is what makes their work visible in the
    // dashboard. The web connector records itself (it owns the SSE broadcast
    // and uses the record id as its message handle), so it is not wrapped.
    if (config.slack) {
      this.connectors.set(
        'slack',
        new RecordingConnector(new SlackConnector(config.slack), this.activity, 'mrkdwn'),
      );
    }
    if (config.telegram) {
      this.connectors.set(
        'telegram',
        new RecordingConnector(new TelegramConnector(config.telegram), this.activity, 'html'),
      );
      // Config admins seed the runtime store so they can /grant from the start.
      for (const id of config.telegram.adminUserIds) this.access.addAdmin(String(id));
    }
    if (config.agent.worktrees) {
      const root = config.agent.worktreeRoot ?? defaultWorktreeRoot();
      if (!config.agent.allowedWorkdirs.includes(root)) {
        config.agent.allowedWorkdirs.push(root);
      }
    }

    // Manual folder grants extend the live allowlist array in place, so
    // ACL, /cd, and project discovery all honor them without re-wiring.
    const extras = new ExtraWorkdirs();
    extras.mergeInto(config.agent.allowedWorkdirs);
    if (extras.list().length > 0) {
      log.warn({ granted: extras.list() }, 'manually granted folders are in the allowlist');
    }

    const worktreeExclude = config.agent.worktrees
      ? [config.agent.worktreeRoot ?? defaultWorktreeRoot()]
      : [];
    const projectIndex = new ProjectIndex(config.agent.allowedWorkdirs, 30_000, worktreeExclude);
    if (config.web) {
      this.connectors.set(
        'web',
        new WebConnector(
          config.web,
          Object.entries(config.agents).map(([name, def]) => ({
            name,
            runner: def.runner,
            model: def.model,
          })),
          projectIndex,
          this.activity,
          config.agent.allowedWorkdirs,
          extras,
        ),
      );
    }

    if (config.schedules.length > 0) {
      const resolveScheduleCwd = (projectOrPath: string): string | undefined => {
        const byName = projectIndex.resolveName(projectOrPath);
        const r = resolveWorkdir(byName ?? projectOrPath, config.agent.allowedWorkdirs);
        return r.ok ? r.path : undefined;
      };
      this.scheduler = new Scheduler(
        config.schedules,
        (d) => {
          const web = this.connectors.get('web');
          if (web instanceof WebConnector) {
            log.info({ schedule: d.name, thread: d.thread }, 'schedule fired');
            web.injectUserMessage(d.thread, d.prompt, { agent: d.agent, cwd: d.cwd });
          }
        },
        log,
        resolveScheduleCwd,
      );
    }

    const runners = new Map([['claude-code', runner]]);

    this.manager = new SessionManager(
      config.agent,
      config.agents,
      runners,
      this.connectors,
      this.store,
      log,
      (msg) => {
        // ACL ran before handle(), so this lookup cannot fail; recompute to
        // keep SessionManager free of config knowledge.
        const decision = checkAccess(this.config, msg, this.access);
        if (!decision.allowed || !decision.cwd) {
          throw new Error(`cwd resolution failed for ${msg.threadKey}`);
        }
        return decision.cwd;
      },
      { socketPath: defaultSocketPath(), cliPath: process.argv[1] ?? '', activity: this.activity },
    );

    const web = this.connectors.get('web');
    if (web instanceof WebConnector) {
      web.setOverviewProvider({
        uptimeMs: () => Date.now() - this.startedAt,
        platforms: () => [...this.connectors.keys()],
        sessions: () => this.manager.snapshot(),
        stats: () => this.manager.stats(),
        maxConcurrent: () => config.agent.maxConcurrentSessions,
        connectors: () => this.connectorStatuses(),
        presence: () => this.presence(),
      });
    }
  }

  async start(): Promise<void> {
    await new ClaudeCodeRunner().preflight();

    const onMessage = (msg: IncomingMessage): void => {
      // Telegram pairing + /grant + /revoke run BEFORE the ACL gate, so a
      // not-yet-allowed user can still complete pairing by DMing the code.
      if (msg.platform === 'telegram') {
        const action = decideTelegramManagement(msg, this.access);
        if (action.kind !== 'none') {
          if (action.kind === 'paired') {
            log.info({ userId: action.userId }, 'telegram admin paired');
          }
          const connector = this.connectors.get('telegram');
          if (connector) {
            void connector
              .post(msg.threadRef, connector.format(action.reply))
              .catch((err: Error) => log.warn({ err: err.message }, 'management reply failed'));
          }
          return;
        }
      }
      const decision = checkAccess(this.config, msg, this.access);
      if (!decision.allowed) {
        log.debug({ threadKey: msg.threadKey, reason: decision.reason }, 'dropped message');
        return;
      }
      this.manager.handle(msg);
    };

    for (const [name, connector] of this.connectors) {
      await connector.start(onMessage);
      log.info({ platform: name }, 'connector started');
    }

    if (this.scheduler) {
      const errors = this.scheduler.validate();
      if (errors.length > 0) {
        throw new Error('invalid schedules:\n' + errors.map((e) => `  - ${e}`).join('\n'));
      }
      if (!this.connectors.has('web')) {
        log.warn('schedules are configured but the web connector is not — skipping them');
      } else {
        this.scheduler.start();
      }
    }

    const webCfg = this.config.web;
    if (webCfg && !['127.0.0.1', 'localhost', '::1'].includes(webCfg.host)) {
      const ip = Object.values(networkInterfaces())
        .flat()
        .find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
      if (ip) {
        log.warn(
          { url: `http://${ip}:${webCfg.port}/#t=${webCfg.token ?? ''}` },
          'console is reachable on your network — open this URL on your phone (keep the token private)',
        );
      }
    }

    if (this.config.telegram && !this.access.hasAnyAdmin()) {
      log.warn(
        'telegram has no admin yet — run `takamul telegram pair` and DM the code to the bot to claim admin',
      );
    }

    this.manager.startIdleGc();
    this.statusServer = startIpcServer({
      status: () => this.status(),
      send: (req) => this.manager.agentSend(req.threadKey, req.from, req.text),
      trigger: (name) => {
        if (!this.scheduler) return { ok: false, error: 'no schedules configured' };
        return this.scheduler.runNow(name)
          ? { ok: true }
          : { ok: false, error: `unknown schedule "${name}" (known: ${this.scheduler.names().join(', ')})` };
      },
      pair: () => {
        if (!this.config.telegram) return { ok: false, error: 'telegram is not configured' };
        return { ok: true, code: this.access.arm() };
      },
    });
    log.info({ platforms: [...this.connectors.keys()] }, 'takamul daemon ready');
  }

  /** Per-connector transport health for the overview/status surfaces. */
  private connectorStatuses(): ConnectorStatus[] {
    return [...this.connectors.entries()].map(([platform, c]) => {
      const h = c.health?.();
      return h
        ? { platform, state: h.state, since: h.since, lastInboundAt: h.lastInboundAt, attempts: h.attempts, detail: h.detail }
        : { platform, state: 'connected', since: this.startedAt };
    });
  }

  /** Humans connected right now: web/terminal surfaces + recent chat users. */
  private presence(): PresenceEntry[] {
    const out: PresenceEntry[] = [];
    const web = this.connectors.get('web');
    if (web instanceof WebConnector) out.push(...web.webPresence());
    const tg = this.connectors.get('telegram');
    if (tg instanceof TelegramConnector) {
      for (const u of tg.recentUsers()) {
        out.push({ kind: 'telegram', name: u.name, since: u.lastSeen });
      }
    }
    return out;
  }

  status(): DaemonStatus {
    return {
      pid: process.pid,
      uptimeMs: Date.now() - this.startedAt,
      platforms: [...this.connectors.keys()],
      connectors: this.connectorStatuses(),
      sessions: this.manager.snapshot(),
    };
  }

  async stop(): Promise<void> {
    log.info('shutting down…');
    this.scheduler?.stop();
    await this.manager.shutdown();
    await Promise.allSettled([...this.connectors.values()].map((c) => c.stop()));
    this.activity.flush();
    this.statusServer?.close();
  }
}
