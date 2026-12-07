import type { Config } from '../config/schema.js';
import { resolveWorkdir } from '../config/loader.js';
import type { IncomingMessage } from './types.js';

export interface AclDecision {
  allowed: boolean;
  /** Resolved absolute working directory (when allowed). */
  cwd?: string;
  /** Debug-level reason for silent drops. Never sent back to the platform. */
  reason?: string;
}

/**
 * Fail-closed access control: platform configured -> user allowlisted ->
 * channel mapped -> cwd valid. Denials are silent (no reply to strangers;
 * no probing oracle).
 */
export function checkAccess(config: Config, msg: IncomingMessage): AclDecision {
  let allowedUsers: string[];
  let mapping: Record<string, { cwd: string }>;

  if (msg.platform === 'web') {
    // The web UI binds to 127.0.0.1 only; whoever reaches it is the local user.
    if (!config.web) return { allowed: false, reason: 'web not configured' };
    const requested = msg.cwd ?? config.web.cwd;
    if (!requested) {
      // No project on this message: existing threads already carry their
      // cwd in the session manager, which enforces the choice for new ones.
      return { allowed: true };
    }
    const workdir = resolveWorkdir(requested, config.agent.allowedWorkdirs);
    if (!workdir.ok) return { allowed: false, reason: workdir.reason };
    return { allowed: true, cwd: workdir.path };
  }

  if (msg.platform === 'slack') {
    if (!config.slack) return { allowed: false, reason: 'slack not configured' };
    allowedUsers = config.slack.allowedUserIds;
    mapping = config.slack.channels;
  } else if (msg.platform === 'telegram') {
    if (!config.telegram) return { allowed: false, reason: 'telegram not configured' };
    allowedUsers = config.telegram.allowedUserIds.map(String);
    mapping = config.telegram.chats;
  } else {
    return { allowed: false, reason: `unknown platform ${msg.platform}` };
  }

  if (!allowedUsers.includes(msg.userId)) {
    return { allowed: false, reason: `user ${msg.userId} not in allowlist` };
  }

  const channel = mapping[msg.channelId] ?? mapping['*'];
  if (!channel) {
    return { allowed: false, reason: `channel ${msg.channelId} not mapped` };
  }

  const workdir = resolveWorkdir(channel.cwd, config.agent.allowedWorkdirs);
  if (!workdir.ok) {
    return { allowed: false, reason: workdir.reason };
  }

  return { allowed: true, cwd: workdir.path };
}
