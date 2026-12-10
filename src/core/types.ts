/**
 * Core seams of takamul. Everything else in the system depends on these
 * interfaces; connectors and agent runners are plugged in behind them.
 *
 * Import rules: core never imports from connectors/ or agent/.
 */

/** Opaque per-platform payload a connector needs to address a thread. */
export interface ThreadRef {
  platform: string;
  /**
   * Platform-qualified thread id ("web:ab12", "telegram:123:topic:4"). Carried
   * on the ref so outbound messages can be recorded centrally, regardless of
   * which bridge they go out on.
   */
  threadKey?: string;
  /** Platform-specific addressing data (channel id, thread ts, chat id, topic id...). */
  [key: string]: unknown;
}

/** Handle to a posted message so it can be edited later. */
export interface MessageHandle {
  platform: string;
  [key: string]: unknown;
}

/**
 * How the message addressed the bot. "mention" and "dm" may start a new
 * session; "reply" (an unaddressed message inside a thread) only continues an
 * existing one.
 */
export type MessageKind = 'mention' | 'dm' | 'reply';

/** A normalized inbound chat message. */
export interface IncomingMessage {
  /** Stable session key, e.g. "slack:C123:1712345.6789" or "telegram:456:topic:12". */
  threadKey: string;
  threadRef: ThreadRef;
  platform: string;
  userId: string;
  /** Human-readable sender name for attribution (e.g. Telegram name, web handle). */
  authorName?: string;
  channelId: string;
  text: string;
  kind: MessageKind;
  /**
   * Explicit agent choice from the connector (e.g. the web UI picker).
   * When absent, the session manager routes by a "name:" / "@name" prefix
   * in the text, falling back to the default agent.
   */
  agent?: string;
  /**
   * Working directory chosen for this thread (web project picker). Must be
   * connector-resolved from a trusted list, never raw client input; the ACL
   * still validates it against agent.allowedWorkdirs (fail closed).
   */
  cwd?: string;
}

/** Platform limits the renderer must respect. */
export interface PlatformLimits {
  /** Hard cap on message text length for this platform. */
  maxMessageChars: number;
  /** Minimum interval between edits of the same message. */
  minEditIntervalMs: number;
}

/** Liveness of a connector's transport, surfaced for health/observability. */
export type ConnectorState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'failed';

export interface ConnectorHealth {
  state: ConnectorState;
  /** When the connector entered the current state (epoch ms). */
  since: number;
  /** Last real inbound event (not a synthetic ping); absent if none yet. */
  lastInboundAt?: number;
  /** Reconnect attempts since the last successful connect. */
  attempts?: number;
  /** Short human-readable reason, e.g. the 409 that forced a reconnect. */
  detail?: string;
}

/**
 * The platform seam. Slack and Telegram implement this today; Teams later.
 * Connectors own their transport (Socket Mode WebSocket, long polling) and
 * normalize events into IncomingMessage.
 */
export interface PlatformConnector {
  readonly platform: string;
  readonly limits: PlatformLimits;
  start(handler: (msg: IncomingMessage) => void): Promise<void>;
  stop(): Promise<void>;
  post(ref: ThreadRef, text: string): Promise<MessageHandle>;
  edit(handle: MessageHandle, text: string): Promise<void>;
  /** Convert CommonMark-ish agent output to this platform's dialect. */
  format(markdown: string): string;
  /** Current transport liveness. Optional: connectors without one report connected. */
  health?(): ConnectorHealth | undefined;
}

/** Normalized events emitted by an agent turn. */
export type AgentEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'text'; delta: string }
  | { type: 'tool'; name: string; summary: string }
  | {
      type: 'result';
      ok: boolean;
      durationMs: number;
      costUsd?: number;
      error?: string;
    };

export interface AgentRunOptions {
  prompt: string;
  cwd: string;
  resumeSessionId?: string;
  permissionMode: string;
  allowDangerous: boolean;
  /** Model override for this agent (runner-specific id). */
  model?: string;
  /** Permission rules granted without prompting (e.g. ["Bash(npm test:*)"]). */
  allowedTools?: string[];
  /** Extra text appended to the runner's standard system prompt. */
  systemPromptAppend?: string;
  /** Extra environment variables for the session's process. */
  env?: Record<string, string>;
  abort: AbortSignal;
}

/**
 * The agent seam. ClaudeCodeRunner implements this; future CLIs (Codex,
 * Gemini CLI) or a subprocess-based runner slot in behind the same interface.
 */
export interface AgentRunner {
  run(opts: AgentRunOptions): AsyncIterable<AgentEvent>;
  /** Verify the underlying CLI is installed and authenticated. Throws with an actionable message if not. */
  preflight(): Promise<void>;
}

/** Status snapshot served over the IPC socket for `takamul status`. */
export interface SessionSnapshot {
  threadKey: string;
  agent: string;
  cwd: string;
  state: 'running' | 'queued' | 'waiting' | 'idle';
  claudeSessionId?: string;
  idleMs: number;
  /** A running turn has produced no output for a while — likely blocked (e.g. a dev server). */
  stalled?: boolean;
  queuedMessages: number;
  /** A turn finished and no user message has arrived since ("needs you"). */
  awaitingReply: boolean;
  /** Cumulative cost and completed turns for this session (daemon lifetime). */
  costUsd: number;
  turns: number;
  /** Original repo when the session runs in a dedicated worktree. */
  repoCwd?: string;
}

/** Daemon-lifetime totals (since start — not calendar-day). */
export interface RunStats {
  spendUsd: number;
  turnsCompleted: number;
}

export interface DaemonStatus {
  pid: number;
  uptimeMs: number;
  platforms: string[];
  /** Per-connector transport health (empty for connectors without health()). */
  connectors?: Array<{
    platform: string;
    state: string;
    since: number;
    lastInboundAt?: number;
    attempts?: number;
    detail?: string;
  }>;
  sessions: SessionSnapshot[];
}
