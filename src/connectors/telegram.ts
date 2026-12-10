import { Bot, GrammyError } from 'grammy';
import { autoRetry } from '@grammyjs/auto-retry';
import type { TelegramConfig } from '../config/schema.js';
import type {
  ConnectorHealth,
  ConnectorState,
  IncomingMessage,
  MessageHandle,
  PlatformConnector,
  PlatformLimits,
  ThreadRef,
} from '../core/types.js';
import { htmlToPlain, toTelegramHtml } from '../render/markdown.js';
import { log } from '../log.js';
import { backoffDelay, classifyPollError, describeError } from './reconnect.js';

/** A human who has messaged the bot — for the connected-users roster. */
export interface TelegramUser {
  id: string;
  name: string;
  lastSeen: number;
}

/** The raw facts about one inbound Telegram text message, backend-agnostic. */
export interface TelegramInbound {
  chatId: number;
  chatType: string;
  text: string;
  fromId: number;
  fromIsBot: boolean;
  messageThreadId?: number;
  replyToUsername?: string;
}

/**
 * Pure routing core: decide whether a message is for us and how it maps to a
 * thread. Mirrors the dm/mention/reply rules of the live handler; exported so
 * the logic is testable without a Bot API connection.
 */
export function routeInbound(
  m: TelegramInbound,
  botUsername: string,
): { kind: IncomingMessage['kind']; threadKey: string; topicId?: number; text: string } | null {
  if (m.fromIsBot) return null;
  const isPrivate = m.chatType === 'private';
  const mentionTag = `@${botUsername}`;
  const mentioned = m.text.includes(mentionTag);
  const repliedToBot = m.replyToUsername === botUsername;

  let kind: IncomingMessage['kind'];
  if (isPrivate) kind = 'dm';
  else if (mentioned) kind = 'mention';
  else if (m.messageThreadId !== undefined || repliedToBot) kind = 'reply';
  else return null; // plain group chatter without a mention is not for us

  const threadKey =
    !isPrivate && m.messageThreadId !== undefined
      ? `telegram:${m.chatId}:topic:${m.messageThreadId}`
      : `telegram:${m.chatId}`;
  return { kind, threadKey, topicId: m.messageThreadId, text: m.text.replaceAll(mentionTag, '').trim() };
}

interface TelegramThreadRef extends ThreadRef {
  platform: 'telegram';
  chatId: number;
  topicId?: number;
}

interface TelegramHandle extends MessageHandle {
  platform: 'telegram';
  chatId: number;
  messageId: number;
  /** Set once an edit fell back to plain text; later edits skip HTML. */
  plain?: boolean;
}

function isParseError(err: unknown): boolean {
  return (
    err instanceof GrammyError &&
    err.error_code === 400 &&
    /parse entities/i.test(err.description)
  );
}

function isNotModified(err: unknown): boolean {
  return (
    err instanceof GrammyError &&
    err.error_code === 400 &&
    /message is not modified/i.test(err.description)
  );
}

/**
 * Telegram connector over long polling: outbound HTTP only, no public URL.
 * DMs always reach the bot; in groups a @botname mention starts a session and
 * further topic/chat messages continue it. Flood control (429) is handled by
 * the auto-retry transformer.
 */
export class TelegramConnector implements PlatformConnector {
  readonly platform = 'telegram';
  readonly limits: PlatformLimits = {
    maxMessageChars: 4096,
    minEditIntervalMs: 2000,
  };

  private bot: Bot;
  private botUsername = '';
  private running: Promise<void> | null = null;
  private stopped = false;
  private readonly hideLocalAddresses: boolean;

  // Transport health (surfaced via health()).
  private state: ConnectorState = 'connecting';
  private stateSince = Date.now();
  private lastInboundAt: number | undefined;
  private attempts = 0;
  private detail: string | undefined;

  /** Humans who have messaged the bot, for the connected-users roster. */
  private readonly users = new Map<string, TelegramUser>();

  constructor(_config: TelegramConfig) {
    this.bot = new Bot(_config.botToken);
    this.bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 30 }));
    this.hideLocalAddresses = _config.hideLocalAddresses;
  }

  health(): ConnectorHealth {
    return {
      state: this.state,
      since: this.stateSince,
      lastInboundAt: this.lastInboundAt,
      attempts: this.attempts,
      detail: this.detail,
    };
  }

  /** Users seen within `windowMs` (default 15 min), most recent first. */
  recentUsers(windowMs = 15 * 60_000, now = Date.now()): TelegramUser[] {
    return [...this.users.values()]
      .filter((u) => now - u.lastSeen <= windowMs)
      .sort((a, b) => b.lastSeen - a.lastSeen);
  }

  private setState(state: ConnectorState, detail?: string): void {
    if (this.state !== state) {
      this.state = state;
      this.stateSince = Date.now();
    }
    this.detail = detail;
  }

  async start(handler: (msg: IncomingMessage) => void): Promise<void> {
    // getMe both validates the token (a revoked token fails here, fatally) and
    // gives us the @username needed for mention routing.
    const me = await this.bot.api.getMe();
    this.botUsername = me.username ?? '';
    if (!this.botUsername) {
      throw new Error('Telegram getMe returned no bot username; check the bot token');
    }

    this.bot.on('message:text', (ctx) => {
      const m = ctx.message;
      if (!m.from) return;
      this.lastInboundAt = Date.now();
      const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ')
        || (m.from.username ? `@${m.from.username}` : String(m.from.id));
      this.users.set(String(m.from.id), { id: String(m.from.id), name, lastSeen: Date.now() });
      const routed = routeInbound(
        {
          chatId: ctx.chat.id,
          chatType: ctx.chat.type,
          text: m.text,
          fromId: m.from.id,
          fromIsBot: m.from.is_bot,
          messageThreadId: m.message_thread_id,
          replyToUsername: m.reply_to_message?.from?.username,
        },
        this.botUsername,
      );
      if (!routed) return;
      const ref: TelegramThreadRef = {
        platform: 'telegram',
        threadKey: routed.threadKey,
        chatId: ctx.chat.id,
        topicId: routed.topicId,
      };
      handler({
        platform: 'telegram',
        threadKey: routed.threadKey,
        threadRef: ref,
        userId: String(m.from.id),
        authorName: name,
        channelId: String(ctx.chat.id),
        text: routed.text,
        kind: routed.kind,
      });
    });

    // A throw inside a message handler must be visible, not fatal or silent.
    this.bot.catch((err) => {
      log.error({ err: err.error }, 'telegram handler error');
    });

    // Supervised long polling: survive a transient drop (network, or a 409 from
    // a second getUpdates consumer) by backing off and re-acquiring, instead of
    // dying silently. Only a revoked token (401) is terminal.
    this.running = this.pollLoop();
  }

  private async pollLoop(): Promise<void> {
    while (!this.stopped) {
      try {
        this.setState(this.attempts === 0 ? 'connecting' : 'reconnecting');
        await this.bot.start({
          drop_pending_updates: true,
          onStart: () => {
            this.attempts = 0;
            this.setState('connected');
            log.info(`telegram connector up as @${this.botUsername}`);
          },
        });
        // bot.start() resolves only after a clean stop().
        this.setState('disconnected');
        return;
      } catch (err) {
        if (this.stopped) return;
        try {
          await this.bot.stop();
        } catch {
          /* already stopped */
        }
        if (classifyPollError(err) === 'terminal') {
          this.setState('failed', describeError(err));
          log.error({ err: describeError(err) }, 'telegram polling failed (terminal) — not retrying');
          return;
        }
        this.attempts += 1;
        const delay = backoffDelay(this.attempts);
        this.setState('reconnecting', describeError(err));
        log.warn(
          { attempt: this.attempts, delayMs: delay, reason: describeError(err) },
          'telegram polling dropped — reconnecting',
        );
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.bot.stop().catch(() => undefined);
    await this.running?.catch(() => undefined);
    this.setState('disconnected');
  }

  async post(ref: ThreadRef, text: string): Promise<MessageHandle> {
    const r = ref as TelegramThreadRef;
    const body = text.slice(0, this.limits.maxMessageChars);
    const opts = r.topicId !== undefined ? { message_thread_id: r.topicId } : {};
    let plain = false;
    let message;
    try {
      message = await this.bot.api.sendMessage(r.chatId, body, {
        ...opts,
        parse_mode: 'HTML',
      });
    } catch (err) {
      if (!isParseError(err)) throw err;
      plain = true;
      message = await this.bot.api.sendMessage(r.chatId, htmlToPlain(body), opts);
    }
    const handle: TelegramHandle = {
      platform: 'telegram',
      chatId: r.chatId,
      messageId: message.message_id,
      plain,
    };
    return handle;
  }

  async edit(handle: MessageHandle, text: string): Promise<void> {
    const h = handle as TelegramHandle;
    const body = text.slice(0, this.limits.maxMessageChars);
    try {
      if (h.plain) {
        await this.bot.api.editMessageText(h.chatId, h.messageId, htmlToPlain(body));
      } else {
        await this.bot.api.editMessageText(h.chatId, h.messageId, body, {
          parse_mode: 'HTML',
        });
      }
    } catch (err) {
      if (isNotModified(err)) return;
      if (!isParseError(err)) throw err;
      h.plain = true;
      try {
        await this.bot.api.editMessageText(h.chatId, h.messageId, htmlToPlain(body));
      } catch (err2) {
        if (!isNotModified(err2)) throw err2;
      }
    }
  }

  format(markdown: string): string {
    const text = this.hideLocalAddresses ? hideLocalUrls(markdown) : markdown;
    return toTelegramHtml(text);
  }
}

/** URLs whose host is a loopback/any address — a dev server the agent mentioned. */
const LOCAL_URL_RE =
  /\bhttps?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]|\[::\])(?::\d+)?(?:\/\S*)?/gi;

/** Replace localhost/loopback URLs so a dev host isn't leaked into a chat. */
export function hideLocalUrls(text: string): string {
  return text.replace(LOCAL_URL_RE, '[local link hidden]');
}
