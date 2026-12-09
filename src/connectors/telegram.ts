import { Bot, GrammyError } from 'grammy';
import { autoRetry } from '@grammyjs/auto-retry';
import type { TelegramConfig } from '../config/schema.js';
import type {
  IncomingMessage,
  MessageHandle,
  PlatformConnector,
  PlatformLimits,
  ThreadRef,
} from '../core/types.js';
import { htmlToPlain, toTelegramHtml } from '../render/markdown.js';
import { log } from '../log.js';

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

  constructor(_config: TelegramConfig) {
    this.bot = new Bot(_config.botToken);
    this.bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 30 }));
  }

  async start(handler: (msg: IncomingMessage) => void): Promise<void> {
    const me = await this.bot.api.getMe();
    this.botUsername = me.username ?? '';
    if (!this.botUsername) {
      throw new Error('Telegram getMe returned no bot username; check the bot token');
    }

    this.bot.on('message:text', (ctx) => {
      const m = ctx.message;
      if (!m.from) return;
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
        chatId: ctx.chat.id,
        topicId: routed.topicId,
      };
      handler({
        platform: 'telegram',
        threadKey: routed.threadKey,
        threadRef: ref,
        userId: String(m.from.id),
        channelId: String(ctx.chat.id),
        text: routed.text,
        kind: routed.kind,
      });
    });

    // A throw inside a message handler must be visible, not fatal or silent.
    this.bot.catch((err) => {
      log.error({ err: err.error }, 'telegram handler error');
    });

    // bot.start() long-polls until stopped; it resolves only on stop. Dropping
    // pending updates keeps a restart from replaying prompts queued while the
    // daemon was down. A long-poll death (revoked token, 409 from a second
    // getUpdates consumer) must land in the log, not vanish.
    this.running = this.bot.start({
      drop_pending_updates: true,
      onStart: () => log.info(`telegram connector up as @${this.botUsername}`),
    });
    this.running.catch((err: Error) => {
      log.error({ err }, 'telegram long polling stopped unexpectedly');
    });
  }

  async stop(): Promise<void> {
    await this.bot.stop();
    await this.running?.catch(() => undefined);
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
    return toTelegramHtml(markdown);
  }
}
