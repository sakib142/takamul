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
      if (!m.from || m.from.is_bot) return;

      const isPrivate = ctx.chat.type === 'private';
      const mentionTag = `@${this.botUsername}`;
      const mentioned = m.text.includes(mentionTag);
      const repliedToBot = m.reply_to_message?.from?.username === this.botUsername;

      let kind: IncomingMessage['kind'];
      if (isPrivate) kind = 'dm';
      else if (mentioned) kind = 'mention';
      else if (m.message_thread_id !== undefined || repliedToBot) kind = 'reply';
      else return; // plain group chatter without a mention is not for us

      const topicId = m.message_thread_id;
      const threadKey = isPrivate
        ? `telegram:${ctx.chat.id}`
        : topicId !== undefined
          ? `telegram:${ctx.chat.id}:topic:${topicId}`
          : `telegram:${ctx.chat.id}`;
      const ref: TelegramThreadRef = {
        platform: 'telegram',
        chatId: ctx.chat.id,
        topicId,
      };
      handler({
        platform: 'telegram',
        threadKey,
        threadRef: ref,
        userId: String(m.from.id),
        channelId: String(ctx.chat.id),
        text: m.text.replaceAll(mentionTag, '').trim(),
        kind,
      });
    });

    // bot.start() long-polls until stopped; it resolves only on stop.
    this.running = this.bot.start({
      onStart: () => undefined,
    });
    this.running.catch(() => undefined);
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
