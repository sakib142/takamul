import type {
  AgentEvent,
  AgentRunner,
  AgentRunOptions,
  IncomingMessage,
  MessageHandle,
  PlatformConnector,
  PlatformLimits,
  ThreadRef,
} from '../../src/core/types.js';

export interface RecordedCall {
  op: 'post' | 'edit';
  messageId: number;
  text: string;
  at: number;
}

/** Records every post/edit with a timestamp; returns incrementing handles. */
export class FakeConnector implements PlatformConnector {
  readonly platform = 'fake';
  readonly limits: PlatformLimits;
  calls: RecordedCall[] = [];
  private nextId = 1;

  constructor(limits: Partial<PlatformLimits> = {}) {
    this.limits = {
      maxMessageChars: limits.maxMessageChars ?? 4000,
      minEditIntervalMs: limits.minEditIntervalMs ?? 100,
    };
  }

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  async post(_ref: ThreadRef, text: string): Promise<MessageHandle> {
    const id = this.nextId++;
    this.calls.push({ op: 'post', messageId: id, text, at: Date.now() });
    return { platform: 'fake', id };
  }

  async edit(handle: MessageHandle, text: string): Promise<void> {
    this.calls.push({
      op: 'edit',
      messageId: handle.id as number,
      text,
      at: Date.now(),
    });
  }

  format(markdown: string): string {
    return markdown; // identity: tests assert on raw content
  }

  /** Final text of each message, in post order. */
  finalTexts(): string[] {
    const byId = new Map<number, string>();
    for (const c of this.calls) byId.set(c.messageId, c.text);
    return [...byId.values()];
  }
}

/** Replays a canned event list, optionally yielding to the macrotask queue. */
export class ScriptedAgentRunner implements AgentRunner {
  runCount = 0;
  lastOptions: AgentRunOptions | null = null;

  constructor(
    private readonly script: AgentEvent[] | ((opts: AgentRunOptions) => AgentEvent[]),
    private readonly delayMs = 0,
  ) {}

  async preflight(): Promise<void> {}

  async *run(opts: AgentRunOptions): AsyncIterable<AgentEvent> {
    this.runCount++;
    this.lastOptions = opts;
    const events =
      typeof this.script === 'function' ? this.script(opts) : this.script;
    for (const ev of events) {
      if (this.delayMs > 0) {
        await new Promise((r) => setTimeout(r, this.delayMs));
      } else {
        await Promise.resolve();
      }
      if (opts.abort.aborted) {
        yield { type: 'result', ok: false, durationMs: 1, error: 'interrupted' };
        return;
      }
      yield ev;
    }
  }
}

export function makeMessage(over: Partial<IncomingMessage> = {}): IncomingMessage {
  return {
    platform: 'fake',
    threadKey: 'fake:chan:1',
    threadRef: { platform: 'fake' },
    userId: 'U1',
    channelId: 'chan',
    text: 'do something',
    kind: 'mention',
    ...over,
  };
}
