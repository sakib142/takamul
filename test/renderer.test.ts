import { describe, expect, it } from 'vitest';
import { StreamRenderer } from '../src/render/stream-renderer.js';
import { FakeConnector } from './fakes/index.js';

const ref = { platform: 'fake' };

async function drive(
  connector: FakeConnector,
  events: Parameters<StreamRenderer['onEvent']>[0][],
): Promise<StreamRenderer> {
  const renderer = new StreamRenderer(connector, ref);
  await renderer.start();
  for (const ev of events) await renderer.onEvent(ev);
  return renderer;
}

describe('StreamRenderer', () => {
  it('posts a placeholder, then edits to the final text with a success footer', async () => {
    const connector = new FakeConnector({ minEditIntervalMs: 1 });
    await drive(connector, [
      { type: 'session', sessionId: 's1' },
      { type: 'text', delta: 'Hello ' },
      { type: 'text', delta: 'world.' },
      { type: 'result', ok: true, durationMs: 42_000, costUsd: 0.03 },
    ]);
    expect(connector.calls[0]).toMatchObject({ op: 'post' });
    expect(connector.calls[0]!.text).toContain('working');
    const final = connector.finalTexts()[0]!;
    expect(final).toContain('Hello world.');
    expect(final).toContain('✓ 42s · $0.03');
    expect(final).not.toContain('▍');
  });

  it('renders tool activity lines and dedupes consecutive repeats', async () => {
    const connector = new FakeConnector({ minEditIntervalMs: 1 });
    await drive(connector, [
      { type: 'tool', name: 'Bash', summary: 'Bash: npm test' },
      { type: 'tool', name: 'Bash', summary: 'Bash: npm test' },
      { type: 'tool', name: 'Read', summary: 'Read: src/app.ts' },
      { type: 'text', delta: 'Done.' },
      { type: 'result', ok: true, durationMs: 1000 },
    ]);
    const final = connector.finalTexts()[0]!;
    expect(final.match(/⚙︎ Bash: npm test/g)).toHaveLength(1);
    expect(final).toContain('⚙︎ Read: src/app.ts');
    expect(final).toContain('Done.');
  });

  it('shows a failure footer on error results', async () => {
    const connector = new FakeConnector({ minEditIntervalMs: 1 });
    await drive(connector, [
      { type: 'text', delta: 'partial' },
      { type: 'result', ok: false, durationMs: 5000, error: 'interrupted' },
    ]);
    expect(connector.finalTexts()[0]).toContain('✗ interrupted');
  });

  it('splits into a continuation message when the buffer exceeds the cap', async () => {
    const connector = new FakeConnector({ maxMessageChars: 1200, minEditIntervalMs: 1 });
    const chunk = 'lorem ipsum dolor sit amet. '.repeat(10) + '\n\n';
    const events: Parameters<StreamRenderer['onEvent']>[0][] = [];
    for (let i = 0; i < 6; i++) events.push({ type: 'text', delta: chunk });
    events.push({ type: 'result', ok: true, durationMs: 1000 });
    await drive(connector, events);

    const posts = connector.calls.filter((c) => c.op === 'post');
    expect(posts.length).toBeGreaterThan(1);
    const finals = connector.finalTexts();
    // No message may exceed the platform cap.
    for (const text of finals) {
      expect(text.length).toBeLessThanOrEqual(1200);
    }
    // All content survives across the split.
    const joined = finals.join('');
    expect(joined.match(/lorem ipsum/g)!.length).toBe(60);
    // Footer lands on the last message only.
    expect(finals[finals.length - 1]).toContain('✓');
  });

  it('marks the message interrupted on shutdown', async () => {
    const connector = new FakeConnector({ minEditIntervalMs: 1 });
    const renderer = new StreamRenderer(connector, ref);
    await renderer.start();
    await renderer.onEvent({ type: 'text', delta: 'half done' });
    await renderer.interrupt('⚠ daemon shutting down');
    const final = connector.finalTexts()[0]!;
    expect(final).toContain('half done');
    expect(final).toContain('⚠ daemon shutting down');
  });

  it('throttles intermediate edits', async () => {
    const connector = new FakeConnector({ minEditIntervalMs: 50 });
    const renderer = new StreamRenderer(connector, ref);
    await renderer.start();
    for (let i = 0; i < 20; i++) {
      await renderer.onEvent({ type: 'text', delta: `word${i} ` });
    }
    await renderer.onEvent({ type: 'result', ok: true, durationMs: 1000 });
    const edits = connector.calls.filter((c) => c.op === 'edit');
    // 20 rapid deltas within one interval collapse into very few edits.
    expect(edits.length).toBeLessThan(6);
    expect(connector.finalTexts()[0]).toContain('word19');
  });
});
