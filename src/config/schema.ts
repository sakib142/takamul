import { z } from 'zod';

/** A channel/chat mapping: which working directory the agent runs in. */
export const channelConfigSchema = z.object({
  cwd: z.string().min(1),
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
  /** Chat id (as string, may be negative for groups) -> mapping. "*" is an optional catch-all. */
  chats: z.record(z.string(), channelConfigSchema).default({}),
});

export const webConfigSchema = z.object({
  /** Local-only chat UI; the server binds to 127.0.0.1. */
  port: z.number().int().min(1).max(65535).default(8787),
  cwd: z.string().min(1),
});

export const agentConfigSchema = z
  .object({
    permissionMode: z
      .enum(['default', 'acceptEdits', 'plan', 'dontAsk', 'bypassPermissions'])
      .default('acceptEdits'),
    /** Required opt-in for bypassPermissions. */
    dangerouslyAllowAll: z.boolean().default(false),
    maxConcurrentSessions: z.number().int().min(1).max(20).default(3),
    idleTimeoutMinutes: z.number().int().min(1).default(60),
    /** Every mapped cwd must resolve inside one of these roots. */
    allowedWorkdirs: z.array(z.string().min(1)).min(1),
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
    slack: slackConfigSchema.optional(),
    telegram: telegramConfigSchema.optional(),
    web: webConfigSchema.optional(),
  })
  .refine((c) => c.slack || c.telegram || c.web, {
    message: 'configure at least one platform ("slack", "telegram", and/or "web")',
  });

export type ChannelConfig = z.infer<typeof channelConfigSchema>;
export type WebConfig = z.infer<typeof webConfigSchema>;
export type SlackConfig = z.infer<typeof slackConfigSchema>;
export type TelegramConfig = z.infer<typeof telegramConfigSchema>;
export type AgentConfig = z.infer<typeof agentConfigSchema>;
export type Config = z.infer<typeof configSchema>;
