import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ActivityStore } from '../src/core/activity-store.js';
import { RecordingConnector } from '../src/core/recording-connector.js';
import type {
  IncomingMessage,
  MessageHandle,
  PlatformConnector,
  PlatformLimits,
  ThreadRef,
} from '../src/core/types.js';

/** A connector whose handle id deliberately differs from any store id. */
class FakeBridge implements PlatformConnector {
  readonly platform = 'telegram';
  readonly limits: PlatformLimits = { maxMessageChars: 4096, minEditIntervalMs: 2000 };
  posted: string[] = [];
  edited: Array<{ handle: MessageHandle; text: string }> = [];
  private seq = 900;
  handler: ((m: IncomingMessage) => void) | null = null;

  async start(handler: (m: IncomingMessage) => void): Promise<void> {
    this.handler = handler;
  }
  async stop(): Promise<void> {}
  async post(_ref: ThreadRef, text: string): Promise<MessageHandle> {
    this.posted.push(text);
    return { platform: 'telegram', messageId: this.seq++ };
  }
  async edit(handle: MessageHandle, text: string): Promise<void> {
    this.edited.push({ handle, text });
  }
  format(markdown: string): string {
    return `<fmt>${markdown}</fmt>`;
  }
}

let dir: string;
const newStore = () => new ActivityStore(join(dir, 'activity.json'));
const ref = (threadKey: string): ThreadRef => ({ platform: 'telegram', threadKey });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'takamul-rec-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('RecordingConnector', () => {
  it('passes platform and limits through from the wrapped connector', () => {
    const inner = new FakeBridge();
    const rec = new RecordingConnector(inner, newStore());
    expect(rec.platform).toBe('telegram');
    expect(rec.limits).toEqual(inner.limits);
    expect(rec.format('hi')).toBe('<fmt>hi</fmt>');
  });

  it('records an inbound instruction with its author, then forwards it', async () => {
    const store = newStore();
    const inner = new FakeBridge();
    const rec = new RecordingConnector(inner, store);
    const seen: IncomingMessage[] = [];
    await rec.start((m) => seen.push(m));

    inner.handler!({
      platform: 'telegram',
      threadKey: 'telegram:55',
      threadRef: ref('telegram:55'),
      userId: '55',
      authorName: 'Sakib',
      channelId: '55',
      text: 'run the tests',
      kind: 'dm',
    });

    expect(seen).toHaveLength(1); // still delivered downstream
    const t = store.get('telegram:55')!;
    expect(t.entries[0]).toMatchObject({ role: 'user', author: 'Sakib', text: '<fmt>run the tests</fmt>' });
  });

  it('falls back to the user id when no display name is known', async () => {
    const store = newStore();
    const inner = new FakeBridge();
    const rec = new RecordingConnector(inner, store);
    await rec.start(() => undefined);
    inner.handler!({
      platform: 'telegram',
      threadKey: 'telegram:7',
      threadRef: ref('telegram:7'),
      userId: '7',
      channelId: '7',
      text: 'hi',
      kind: 'dm',
    });
    expect(store.get('telegram:7')!.entries[0]!.author).toBe('7');
  });

  it('records outbound posts and maps edits onto the right entry', async () => {
    const store = newStore();
    const inner = new FakeBridge();
    const rec = new RecordingConnector(inner, store);

    const h1 = await rec.post(ref('telegram:1'), 'working…');
    const h2 = await rec.post(ref('telegram:1'), 'second message');
    await rec.edit(h1, 'done ✓');

    expect(inner.posted).toEqual(['working…', 'second message']);
    const texts = store.get('telegram:1')!.entries.map((e) => e.text);
    // the edit landed on the FIRST entry, not the most recent one
    expect(texts).toEqual(['done ✓', 'second message']);
    expect(inner.edited[0]!.handle).toBe(h1); // delegated with the real handle
  });

  it('tags the dialect so the UI can render each platform honestly', async () => {
    const store = newStore();
    const rec = new RecordingConnector(new FakeBridge(), store, 'mrkdwn');
    await rec.post(ref('slack:C1:9'), '*bold*');
    expect(store.get('slack:C1:9')!.entries[0]!.dialect).toBe('mrkdwn');
  });

  it('skips recording when the ref carries no threadKey', async () => {
    const store = newStore();
    const rec = new RecordingConnector(new FakeBridge(), store);
    await rec.post({ platform: 'telegram' }, 'orphan');
    expect(store.list()).toEqual([]);
  });

  it('exposes the wrapped connector health', async () => {
    const inner = new FakeBridge();
    const withHealth = Object.assign(inner, {
      health: () => ({ state: 'connected' as const, since: 5 }),
    });
    const rec = new RecordingConnector(withHealth, newStore());
    expect(rec.health()).toEqual({ state: 'connected', since: 5 });
  });
});
