import { z } from 'zod';

/**
 * A channel/chat mapping. `cwd` is optional: when omitted the chat is allowed
 * but starts with no project, and the user picks one with `/projects` + `/cd`
 * (the chat equivalent of the web project picker).
 */
export const channelConfigSchema = z.object({
  cwd: z.string().min(1).optional(),
});

export const slackConfigSchema = z.object({
  botToken: z.string().min(1),
  appToken: z.string().min(1),
  /** Empty or absent list means deny all (fail closed). */
  allowedUserIds: z.array(z.string()).default([]),
  /** Channel id -> mapping. "*" is an optional catch-all. */
  channels: z.record(z.string(), channelConfigSchema).default({}),
});

export const telegramConfigSchema = z.object({
  botToken: z.string().min(1),
  allowedUserIds: z.array(z.number()).default([]),
  /** Static admin seed. Admins can /grant and /revoke at runtime; more admins can be paired in. */
  adminUserIds: z.array(z.number()).default([]),
  /** Chat id (as string, may be negative for groups) -> mapping. "*" is an optional catch-all. */
  chats: z.record(z.string(), channelConfigSchema).default({}),
  /** Rewrite localhost/loopback URLs in outbound messages so a dev host isn't leaked into chat. */
  hideLocalAddresses: z.boolean().default(true),
});

/** A named agent ("teammate"): which runner drives it and an optional model override. */
export const agentDefSchema = z.object({
  runner: z.enum(['claude-code']),
  /** Model override passed to the runner (e.g. "claude-sonnet-5"). */
  model: z.string().min(1).optional(),
  /** Capability tag other agents see when deciding who to delegate to. */
  description: z.string().min(1).optional(),
  /** Max simultaneous turns for this agent across all threads. */
  maxConcurrent: z.number().int().min(1).optional(),
  /** Orchestrator: decomposes multi-part tasks and delegates via mentions. */
  orchestrator: z.boolean().optional(),
});

export const agentsSchema = z
  .record(z.string().regex(/^[a-z0-9_-]+$/i, 'agent names: letters, digits, _ -'), agentDefSchema)
  .refine((a) => Object.keys(a).length > 0, { message: 'define at least one agent' })
  .refine((a) => Object.values(a).filter((d) => d.orchestrator).length <= 1, {
    message: 'at most one agent can be the orchestrator',
  });

/** A cron-driven task posting into its own stable web thread. */
export const scheduleSchema = z.object({
  name: z.string().regex(/^[a-z0-9_-]+$/i, 'schedule names: letters, digits, _ -'),
  cron: z.string().min(1),
  prompt: z.string().min(1),
  /** Agent to address (default agent otherwise). */
  agent: z.string().optional(),
  /** Discovered project name or a path inside allowedWorkdirs. */
  project: z.string().optional(),
});

export const webConfigSchema = z.object({
  /** Chat UI bind address. Default loopback; set "0.0.0.0" for phone/LAN access (token required). */
  host: z.string().min(1).default('127.0.0.1'),
  /** Access token; mandatory when host is not loopback. Sent as ?token= or a Bearer header. */
  token: z.string().min(8).optional(),
  port: z.number().int().min(1).max(65535).default(8787),
  /**
   * Default project directory. Optional: when absent, the UI's project
   * picker (git repos discovered under agent.allowedWorkdirs) chooses
   * the directory per session.
   */
  cwd: z.string().min(1).optional(),
});

export const agentConfigSchema = z
  .object({
    permissionMode: z
      .enum(['default', 'acceptEdits', 'plan', 'dontAsk', 'bypassPermissions'])
      .default('acceptEdits'),
    /** Required opt-in for bypassPermissions. */
    dangerouslyAllowAll: z.boolean().default(false),
    /**
     * Claude Code permission rules granted without prompting, e.g. ["Bash"]
     * or granular forms like ["Bash(npm test:*)"]. Headless sessions cannot
     * answer permission prompts, so anything not allowed here (or covered by
     * permissionMode) is denied.
     */
    allowedTools: z.array(z.string()).default([]),
    maxConcurrentSessions: z.number().int().min(1).max(20).default(3),
    /** Cap on agent-to-agent handoffs per thread per hour (loop backstop). */
    maxHandoffsPerHour: z.number().int().min(1).default(20),
    idleTimeoutMinutes: z.number().int().min(1).default(60),
    /** Every mapped cwd must resolve inside one of these roots. */
    allowedWorkdirs: z.array(z.string().min(1)).min(1),
    /** Give every session its own git worktree so parallel agents never collide. */
    worktrees: z.boolean().default(false),
    /** Where per-session worktrees are created. */
    worktreeRoot: z.string().min(1).optional(),
  })
  .refine(
    (a) => a.permissionMode !== 'bypassPermissions' || a.dangerouslyAllowAll,
    {
      message:
        'permissionMode "bypassPermissions" requires "dangerouslyAllowAll": true',
    },
  );

export const configSchema = z
  .object({
    agent: agentConfigSchema,
    /** Named agents; the first key is the default for unprefixed messages. */
    agents: agentsSchema.default({ claude: { runner: 'claude-code' } }),
    slack: slackConfigSchema.optional(),
    telegram: telegramConfigSchema.optional(),
    web: webConfigSchema.optional(),
    schedules: z.array(scheduleSchema).default([]),
  })
  .refine((c) => c.slack || c.telegram || c.web, {
    message: 'configure at least one platform ("slack", "telegram", and/or "web")',
  });

export type ChannelConfig = z.infer<typeof channelConfigSchema>;
export type WebConfig = z.infer<typeof webConfigSchema>;
export type AgentDef = z.infer<typeof agentDefSchema>;
export type AgentsConfig = z.infer<typeof agentsSchema>;
export type ScheduleConfig = z.infer<typeof scheduleSchema>;
export type SlackConfig = z.infer<typeof slackConfigSchema>;
export type TelegramConfig = z.infer<typeof telegramConfigSchema>;
export type AgentConfig = z.infer<typeof agentConfigSchema>;
export type Config = z.infer<typeof configSchema>;
