import type { ActivityStore, Dialect } from './activity-store.js';
import type {
  ConnectorHealth,
  IncomingMessage,
  MessageHandle,
  PlatformConnector,
  PlatformLimits,
  ThreadRef,
} from './types.js';

/**
 * Wraps a connector so everything it sends is also recorded in the shared
 * activity store. This is what makes a Telegram or Slack conversation visible
 * in the dashboard: without it, outbound text goes straight to the platform and
 * is never seen again.
 *
 * It deliberately records at the connector seam rather than in the renderer, so
 * one-off notices (/help, /status, stop, pairing replies) are captured too, not
 * just agent turns.
 *
 * The web connector keeps its own transcript duties (it owns the SSE broadcast
 * and uses the record id as its message handle), so it is NOT wrapped.
 */
export class RecordingConnector implements PlatformConnector {
  readonly platform: string;
  readonly limits: PlatformLimits;

  /** Delegated handle -> our record id, so edits land on the right entry. */
  private records = new Map<MessageHandle, { threadKey: string; id: number }>();

  constructor(
    private readonly inner: PlatformConnector,
    private readonly store: ActivityStore,
    private readonly dialect: Dialect = 'html',
  ) {
    this.platform = inner.platform;
    this.limits = inner.limits;
  }

  start(handler: (msg: IncomingMessage) => void): Promise<void> {
    // Record the human's instruction as it arrives, before any ACL/routing, so
    // the dashboard shows who asked for what even if the turn never starts.
    return this.inner.start((msg) => {
      this.store.append(msg.threadKey, {
        id: this.store.allocateEntryId(),
        role: 'user',
        text: this.inner.format(msg.text),
        dialect: this.dialect,
        ts: Date.now(),
        author: msg.authorName ?? msg.userId,
      });
      handler(msg);
    });
  }

  stop(): Promise<void> {
    return this.inner.stop();
  }

  async post(ref: ThreadRef, text: string): Promise<MessageHandle> {
    const handle = await this.inner.post(ref, text);
    const threadKey = typeof ref.threadKey === 'string' ? ref.threadKey : undefined;
    if (threadKey) {
      const id = this.store.allocateEntryId();
      this.store.append(threadKey, {
        id,
        role: 'bot',
        text,
        dialect: this.dialect,
        ts: Date.now(),
      });
      this.records.set(handle, { threadKey, id });
    }
    return handle;
  }

  async edit(handle: MessageHandle, text: string): Promise<void> {
    await this.inner.edit(handle, text);
    const rec = this.records.get(handle);
    if (rec) this.store.edit(rec.threadKey, rec.id, text);
  }

  format(markdown: string): string {
    return this.inner.format(markdown);
  }

  health(): ConnectorHealth | undefined {
    return this.inner.health?.();
  }
}
