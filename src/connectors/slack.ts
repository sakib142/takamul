import bolt from '@slack/bolt';
import type { SlackConfig } from '../config/schema.js';
import type {
  IncomingMessage,
  MessageHandle,
  PlatformConnector,
  PlatformLimits,
  ThreadRef,
} from '../core/types.js';
import { toSlack } from '../render/markdown.js';

const { App, LogLevel } = bolt;

interface SlackThreadRef extends ThreadRef {
  platform: 'slack';
  channel: string;
  threadTs: string;
}

interface SlackHandle extends MessageHandle {
  platform: 'slack';
  channel: string;
  ts: string;
}

interface SlackEventBody {
  channel: string;
  channel_type?: string;
  user?: string;
  text?: string;
  ts: string;
  thread_ts?: string;
  bot_id?: string;
  subtype?: string;
}

/**
 * Slack connector over Socket Mode: outbound WebSocket, no public URL.
 * A mention starts a thread session; replies inside that thread continue it;
 * DMs always reach the bot.
 */
export class SlackConnector implements PlatformConnector {
  readonly platform = 'slack';
  readonly limits: PlatformLimits = {
    maxMessageChars: 4000,
    minEditIntervalMs: 1500,
  };

  private app: InstanceType<typeof App>;
  private botUserId = '';

  constructor(private readonly config: SlackConfig) {
    this.app = new App({
      token: config.botToken,
      appToken: config.appToken,
      socketMode: true,
      logLevel: LogLevel.ERROR,
    });
  }

  async start(handler: (msg: IncomingMessage) => void): Promise<void> {
    const auth = await this.app.client.auth.test({ token: this.config.botToken });
    this.botUserId = (auth.user_id as string) ?? '';

    this.app.event('app_mention', async ({ event }) => {
      const e = event as unknown as SlackEventBody;
      if (!e.user || e.bot_id) return;
      handler(this.normalize(e, 'mention'));
    });

    this.app.event('message', async ({ event }) => {
      const e = event as unknown as SlackEventBody;
      if (!e.user || e.bot_id || e.subtype) return;
      if (e.user === this.botUserId) return;
      // app_mention already covers mentions; skip them here to avoid doubles.
      if (e.text?.includes(`<@${this.botUserId}>`)) return;
      if (e.channel_type === 'im') {
        handler(this.normalize(e, 'dm'));
      } else if (e.thread_ts) {
        handler(this.normalize(e, 'reply'));
      }
      // Top-level channel messages without a mention are ignored.
    });

    await this.app.start();
  }

  private normalize(e: SlackEventBody, kind: IncomingMessage['kind']): IncomingMessage {
    const threadTs = e.thread_ts ?? e.ts;
    const text = (e.text ?? '')
      .replace(new RegExp(`<@${this.botUserId}>`, 'g'), '')
      .trim();
    const ref: SlackThreadRef = {
      platform: 'slack',
      threadKey: `slack:${e.channel}:${threadTs}`,
      channel: e.channel,
      threadTs,
    };
    return {
      platform: 'slack',
      threadKey: `slack:${e.channel}:${threadTs}`,
      threadRef: ref,
      userId: e.user!,
      channelId: e.channel,
      text,
      kind,
    };
  }

  async stop(): Promise<void> {
    await this.app.stop();
  }

  async post(ref: ThreadRef, text: string): Promise<MessageHandle> {
    const r = ref as SlackThreadRef;
    const res = await this.app.client.chat.postMessage({
      channel: r.channel,
      thread_ts: r.threadTs,
      text: text.slice(0, this.limits.maxMessageChars),
    });
    const handle: SlackHandle = {
      platform: 'slack',
      channel: r.channel,
      ts: res.ts as string,
    };
    return handle;
  }

  async edit(handle: MessageHandle, text: string): Promise<void> {
    const h = handle as SlackHandle;
    await this.app.client.chat.update({
      channel: h.channel,
      ts: h.ts,
      text: text.slice(0, this.limits.maxMessageChars),
    });
  }

  format(markdown: string): string {
    return toSlack(markdown);
  }
}
