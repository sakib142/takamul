import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SessionManager } from '../src/core/session-manager.js';
import { SessionStore } from '../src/core/session-store.js';
import type { AgentEvent, PlatformConnector } from '../src/core/types.js';
import { FakeConnector, ScriptedAgentRunner, makeMessage } from './fakes/index.js';

const silentLog = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

const okTurn: AgentEvent[] = [
  { type: 'session', sessionId: 'sess-1' },
  { type: 'text', delta: 'done' },
  { type: 'result', ok: true, durationMs: 100 },
];

function setup(opts: {
  script?: AgentEvent[] | ((o: never) => AgentEvent[]);
  delayMs?: number;
  maxConcurrent?: number;
} = {}) {
  const connector = new FakeConnector({ minEditIntervalMs: 1 });
  const runner = new ScriptedAgentRunner(
    (opts.script as AgentEvent[]) ?? okTurn,
    opts.delayMs ?? 0,
  );
  const store = new SessionStore(join(mkdtempSync(join(tmpdir(), 'codemux-')), 's.json'));
  const manager = new SessionManager(
    {
      permissionMode: 'acceptEdits',
      dangerouslyAllowAll: false,
      maxConcurrentSessions: opts.maxConcurrent ?? 3,
      idleTimeoutMinutes: 60,
      allowedWorkdirs: ['/tmp'],
    },
    runner,
    new Map<string, PlatformConnector>([['fake', connector]]),
    store,
    silentLog,
    () => '/tmp',
  );
  return { connector, runner, store, manager };
}

async function settle(ms = 20): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

describe('SessionManager', () => {
  it('runs a turn and persists the session id for resume', async () => {
    const { connector, runner, store, manager } = setup();
    manager.handle(makeMessage());
    await settle();
    expect(runner.runCount).toBe(1);
    expect(store.get('fake:chan:1')?.claudeSessionId).toBe('sess-1');
    expect(connector.finalTexts()[0]).toContain('done');
  });

  it('passes the stored session id as resume on the next turn', async () => {
    const { runner, manager } = setup();
    manager.handle(makeMessage());
    await settle();
    manager.handle(makeMessage({ text: 'follow up' }));
    await settle();
    expect(runner.runCount).toBe(2);
    expect(runner.lastOptions?.resumeSessionId).toBe('sess-1');
    expect(runner.lastOptions?.prompt).toBe('follow up');
  });

  it('queues messages that arrive mid-turn and drains them as one prompt', async () => {
    const { connector, runner, manager } = setup({ delayMs: 30 });
    manager.handle(makeMessage({ text: 'first' }));
    await settle(5);
    manager.handle(makeMessage({ text: 'second' }));
    manager.handle(makeMessage({ text: 'third' }));
    await settle(300);
    expect(runner.runCount).toBe(2);
    expect(runner.lastOptions?.prompt).toBe('second\n\nthird');
    const queued = connector.calls.filter((c) => c.text.includes('queued'));
    expect(queued).toHaveLength(2);
  });

  it('enforces the global concurrency cap with a waiting notice', async () => {
    const { connector, runner, manager } = setup({ delayMs: 40, maxConcurrent: 1 });
    manager.handle(makeMessage({ threadKey: 'fake:a:1' }));
    await settle(5);
    manager.handle(makeMessage({ threadKey: 'fake:b:1' }));
    await settle(5);
    const waiting = connector.calls.filter((c) => c.text.includes('waiting'));
    expect(waiting).toHaveLength(1);
    await settle(500);
    expect(runner.runCount).toBe(2);
  });

  it('ignores unaddressed replies in unknown threads', async () => {
    const { runner, manager } = setup();
    manager.handle(makeMessage({ kind: 'reply', threadKey: 'fake:unknown:9' }));
    await settle();
    expect(runner.runCount).toBe(0);
  });

  it('aborts a running turn on stop', async () => {
    const { connector, runner, manager } = setup({ delayMs: 30 });
    manager.handle(makeMessage({ text: 'long task' }));
    await settle(5);
    manager.handle(makeMessage({ text: 'stop' }));
    await settle(200);
    expect(runner.runCount).toBe(1);
    const stopNotice = connector.calls.find((c) => c.text.includes('stopping'));
    expect(stopNotice).toBeTruthy();
    const final = connector.finalTexts()[0]!;
    expect(final).toContain('✗ interrupted');
  });

  it('interrupts running turns on shutdown', async () => {
    const { connector, manager } = setup({ delayMs: 50 });
    manager.handle(makeMessage({ text: 'long task' }));
    await settle(5);
    await manager.shutdown();
    const texts = connector.finalTexts().join('\n');
    expect(texts).toMatch(/interrupted|shutting down/);
  });

  it('reports sessions in the snapshot', async () => {
    const { manager } = setup({ delayMs: 30 });
    manager.handle(makeMessage());
    await settle(5);
    const snap = manager.snapshot();
    expect(snap).toHaveLength(1);
    expect(snap[0]).toMatchObject({ threadKey: 'fake:chan:1', state: 'running' });
    await settle(300);
    expect(manager.snapshot()[0]!.state).toBe('idle');
  });
});
