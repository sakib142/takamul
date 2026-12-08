import type { Server } from 'node:net';
import type { Config } from './config/schema.js';
import { ClaudeCodeRunner } from './agent/claude-code-runner.js';
import { SlackConnector } from './connectors/slack.js';
import { TelegramConnector } from './connectors/telegram.js';
import { WebConnector } from './connectors/web.js';
import { log } from './log.js';
import { defaultSocketPath, startIpcServer } from './status/ipc.js';
import { checkAccess } from './core/acl.js';
import { ExtraWorkdirs } from './core/extra-workdirs.js';
import { ProjectIndex } from './core/projects.js';
import { defaultWorktreeRoot } from './core/worktrees.js';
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

  constructor(private readonly config: Config) {
    this.store = new SessionStore();
    const runner = new ClaudeCodeRunner();

    if (config.slack) {
      this.connectors.set('slack', new SlackConnector(config.slack));
    }
    if (config.telegram) {
      this.connectors.set('telegram', new TelegramConnector(config.telegram));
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
          new ProjectIndex(config.agent.allowedWorkdirs),
          undefined,
          config.agent.allowedWorkdirs,
          extras,
        ),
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
        const decision = checkAccess(this.config, msg);
        if (!decision.allowed || !decision.cwd) {
          throw new Error(`cwd resolution failed for ${msg.threadKey}`);
        }
        return decision.cwd;
      },
      { socketPath: defaultSocketPath(), cliPath: process.argv[1] ?? '' },
    );

    const web = this.connectors.get('web');
    if (web instanceof WebConnector) {
      web.setOverviewProvider({
        uptimeMs: () => Date.now() - this.startedAt,
        platforms: () => [...this.connectors.keys()],
        sessions: () => this.manager.snapshot(),
        stats: () => this.manager.stats(),
        maxConcurrent: () => config.agent.maxConcurrentSessions,
      });
    }
  }

  async start(): Promise<void> {
    await new ClaudeCodeRunner().preflight();

    const onMessage = (msg: IncomingMessage): void => {
      const decision = checkAccess(this.config, msg);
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

    this.manager.startIdleGc();
    this.statusServer = startIpcServer({
      status: () => this.status(),
      send: (req) => this.manager.agentSend(req.threadKey, req.from, req.text),
    });
    log.info({ platforms: [...this.connectors.keys()] }, 'codemux daemon ready');
  }

  status(): DaemonStatus {
    return {
      pid: process.pid,
      uptimeMs: Date.now() - this.startedAt,
      platforms: [...this.connectors.keys()],
      sessions: this.manager.snapshot(),
    };
  }

  async stop(): Promise<void> {
    log.info('shutting down…');
    await this.manager.shutdown();
    await Promise.allSettled([...this.connectors.values()].map((c) => c.stop()));
    this.statusServer?.close();
  }
}
