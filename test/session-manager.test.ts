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
  agents?: Record<
    string,
    {
      runner: 'claude-code';
      model?: string;
      description?: string;
      maxConcurrent?: number;
      orchestrator?: boolean;
    }
  >;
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
      allowedTools: [],
      maxConcurrentSessions: opts.maxConcurrent ?? 3,
      maxHandoffsPerHour: 20,
      idleTimeoutMinutes: 60,
      allowedWorkdirs: ['/tmp'],
      worktrees: false,
    },
    opts.agents ?? { claude: { runner: 'claude-code' } },
    new Map([['claude-code', runner]]),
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
    expect(store.get('fake:chan:1#claude')?.claudeSessionId).toBe('sess-1');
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

  it('routes to named agents and runs them in parallel in one thread', async () => {
    const { connector, runner, manager } = setup({
      agents: { claude: { runner: 'claude-code' }, reviewer: { runner: 'claude-code' } },
      delayMs: 20,
    });
    manager.handle(makeMessage({ text: 'claude: implement the feature' }));
    manager.handle(makeMessage({ text: '@reviewer review the diff' }));
    await settle(10);
    // Both sessions run at the same time in the same thread.
    const states = manager.snapshot();
    expect(states.map((s) => s.agent).sort()).toEqual(['claude', 'reviewer']);
    expect(states.every((s) => s.state === 'running')).toBe(true);
    await settle(300);
    expect(runner.runCount).toBe(2);
    // Each agent's live message carries its name label.
    const texts = connector.finalTexts().join('\n');
    expect(texts).toContain('**claude**');
    expect(texts).toContain('**reviewer**');
  });

  it('strips the agent prefix from the prompt', async () => {
    const { runner, manager } = setup({
      agents: { claude: { runner: 'claude-code' }, reviewer: { runner: 'claude-code' } },
    });
    manager.handle(makeMessage({ text: 'reviewer: check this please' }));
    await settle();
    expect(runner.lastOptions?.prompt).toBe('check this please');
  });

  it('sends unprefixed follow-ups to the agent already active in the thread', async () => {
    const { runner, manager } = setup({
      agents: { claude: { runner: 'claude-code' }, reviewer: { runner: 'claude-code' } },
    });
    manager.handle(makeMessage({ text: 'reviewer: start a review' }));
    await settle();
    manager.handle(makeMessage({ text: 'and the tests too' }));
    await settle();
    expect(runner.runCount).toBe(2);
    expect(manager.snapshot().map((s) => s.agent)).toEqual(['reviewer']);
  });

  it('passes the agent model override to the runner', async () => {
    const { runner, manager } = setup({
      agents: { fast: { runner: 'claude-code', model: 'claude-sonnet-5' } },
    });
    manager.handle(makeMessage({ text: 'quick check' }));
    await settle();
    expect(runner.lastOptions?.model).toBe('claude-sonnet-5');
  });

  it('stops a single agent with a prefixed stop while others keep running', async () => {
    const { connector, manager } = setup({
      agents: { claude: { runner: 'claude-code' }, reviewer: { runner: 'claude-code' } },
      delayMs: 40,
    });
    manager.handle(makeMessage({ text: 'claude: long task' }));
    manager.handle(makeMessage({ text: 'reviewer: long review' }));
    await settle(10);
    manager.handle(makeMessage({ text: 'claude: stop' }));
    await settle(20);
    const snap = manager.snapshot();
    expect(snap.find((s) => s.agent === 'reviewer')?.state).toBe('running');
    const notice = connector.calls.find((c) => c.text.includes('stopping'));
    expect(notice?.text).toContain('claude');
    expect(notice?.text).not.toContain('reviewer');
    await settle(400);
  });

  it('agentSend posts a note and triggers the mentioned agent', async () => {
    const { connector, runner, manager } = setup({
      agents: { claude: { runner: 'claude-code' }, reviewer: { runner: 'claude-code' } },
    });
    manager.handle(makeMessage({ text: 'build it' }));
    await settle();
    const res = await manager.agentSend('fake:chan:1', 'claude', '@reviewer please review the diff');
    expect(res.ok).toBe(true);
    await settle();
    // The note is visible in the thread, attributed to the sender.
    expect(connector.calls.some((c) => c.text.includes('**claude:** @reviewer'))).toBe(true);
    // The reviewer ran with the stripped prompt, in the same thread, same cwd.
    expect(runner.runCount).toBe(2);
    expect(runner.lastOptions?.prompt).toBe('please review the diff');
    expect(manager.snapshot().map((s) => s.agent).sort()).toEqual(['claude', 'reviewer']);
  });

  it('agentSend without a mention posts but triggers nothing', async () => {
    const { runner, manager } = setup({
      agents: { claude: { runner: 'claude-code' }, reviewer: { runner: 'claude-code' } },
    });
    manager.handle(makeMessage());
    await settle();
    const res = await manager.agentSend('fake:chan:1', 'claude', 'halfway done, tests next');
    expect(res.ok).toBe(true);
    await settle();
    expect(runner.runCount).toBe(1); // no second turn
  });

  it('agentSend ignores self-mentions and unknown threads', async () => {
    const { runner, manager } = setup({
      agents: { claude: { runner: 'claude-code' }, reviewer: { runner: 'claude-code' } },
    });
    manager.handle(makeMessage());
    await settle();
    const self = await manager.agentSend('fake:chan:1', 'claude', '@claude do it again');
    expect(self.ok).toBe(true);
    await settle();
    expect(runner.runCount).toBe(1); // self-mention does not re-trigger
    const missing = await manager.agentSend('fake:ghost:9', 'claude', '@reviewer hi');
    expect(missing.ok).toBe(false);
  });

  it('enforces a per-agent concurrency cap across threads', async () => {
    const { connector, runner, manager } = setup({
      agents: { claude: { runner: 'claude-code', maxConcurrent: 1 } },
      delayMs: 40,
    });
    manager.handle(makeMessage({ threadKey: 'fake:a:1' }));
    await settle(5);
    manager.handle(makeMessage({ threadKey: 'fake:b:1' }));
    await settle(10);
    // Second task waits on the agent cap, not the global semaphore (cap 3).
    const notice = connector.calls.find((c) => c.text.includes('concurrency limit'));
    expect(notice).toBeTruthy();
    expect(manager.snapshot().filter((s) => s.state === 'running')).toHaveLength(1);
    await settle(500);
    expect(runner.runCount).toBe(2);
  });

  it('includes agent descriptions in the delegation roster', async () => {
    const { runner, manager } = setup({
      agents: {
        claude: { runner: 'claude-code' },
        reviewer: { runner: 'claude-code', description: 'reviews diffs', model: 'claude-sonnet-5' },
      },
    });
    manager.handle(makeMessage());
    await settle();
    const hint = runner.lastOptions?.systemPromptAppend ?? '';
    expect(hint).toContain('reviewer (reviews diffs · claude-sonnet-5)');
    expect(hint).not.toContain('ORCHESTRATOR');
  });

  it('adds the orchestrator paragraph only for the flagged agent', async () => {
    const { runner, manager } = setup({
      agents: {
        lead: { runner: 'claude-code', orchestrator: true },
        builder: { runner: 'claude-code', description: 'implements features' },
      },
    });
    manager.handle(makeMessage({ text: 'lead: plan this' }));
    await settle();
    expect(runner.lastOptions?.systemPromptAppend).toContain('You are the ORCHESTRATOR');
    manager.handle(makeMessage({ text: 'builder: do a thing' }));
    await settle();
    expect(runner.lastOptions?.systemPromptAppend).not.toContain('You are the ORCHESTRATOR');
  });

  it('injects the handoff environment and capability note into runs', async () => {
    const { runner, manager } = setup({
      agents: { claude: { runner: 'claude-code' }, reviewer: { runner: 'claude-code' } },
    });
    manager.handle(makeMessage());
    await settle();
    expect(runner.lastOptions?.env?.CODEMUX_THREAD_KEY).toBe('fake:chan:1');
    expect(runner.lastOptions?.env?.CODEMUX_AGENT).toBe('claude');
    expect(runner.lastOptions?.systemPromptAppend).toContain('reviewer');
    expect(runner.lastOptions?.systemPromptAppend).toContain('send');
  });

  it('switches the thread working directory with /cd', async () => {
    const { connector, runner, manager } = setup();
    manager.handle(makeMessage({ text: 'first task' }));
    await settle();
    // Must live under the allowlisted /tmp root (macOS tmpdir() is /var/folders).
    const newDir = mkdtempSync('/tmp/codemux-cd-');
    manager.handle(makeMessage({ text: `/cd ${newDir}` }));
    await settle();
    const note = connector.calls.find((c) => c.text.includes('Working directory'));
    expect(note?.text).toContain(newDir);
    manager.handle(makeMessage({ text: 'second task' }));
    await settle();
    expect(runner.lastOptions?.cwd).toBe(newDir);
  });

  it('rejects /cd outside allowedWorkdirs', async () => {
    const { connector, runner, manager } = setup();
    manager.handle(makeMessage({ text: '/cd /etc' }));
    await settle();
    expect(connector.calls.some((c) => c.text.includes('✗'))).toBe(true);
    expect(runner.runCount).toBe(0);
  });

  it('refuses /cd while a task is running', async () => {
    const { connector, manager } = setup({ delayMs: 40 });
    manager.handle(makeMessage({ text: 'long task' }));
    await settle(5);
    manager.handle(makeMessage({ text: '/cd /tmp' }));
    await settle(10);
    expect(connector.calls.some((c) => c.text.includes('still running'))).toBe(true);
    await settle(300);
  });

  it('answers /help with the command list and agent names without starting a turn', async () => {
    const { connector, runner, manager } = setup({
      agents: { claude: { runner: 'claude-code' }, reviewer: { runner: 'claude-code' } },
    });
    manager.handle(makeMessage({ text: '/help' }));
    await settle();
    expect(runner.runCount).toBe(0);
    const note = connector.calls.find((c) => c.text.includes('In-thread commands'));
    expect(note).toBeTruthy();
    for (const cmd of ['stop', '/cd <path-or-project-name>', '/repo <name>', '/help']) {
      expect(note!.text).toContain(cmd);
    }
    expect(note!.text).toContain('claude, reviewer');
  });

  it('answers /help even mid-turn, without queueing it as a prompt', async () => {
    const { connector, runner, manager } = setup({ delayMs: 30 });
    manager.handle(makeMessage({ text: 'long task' }));
    await settle(5);
    manager.handle(makeMessage({ text: '/help' }));
    await settle(10);
    expect(connector.calls.some((c) => c.text.includes('In-thread commands'))).toBe(true);
    expect(connector.calls.some((c) => c.text.includes('queued'))).toBe(false);
    await settle(300);
    expect(runner.runCount).toBe(1); // /help never reaches the agent
  });

  it('tracks awaitingReply, per-session cost, and run stats', async () => {
    const { manager } = setup({
      script: [
        { type: 'session', sessionId: 's1' },
        { type: 'text', delta: 'done' },
        { type: 'result', ok: true, durationMs: 100, costUsd: 1.25 },
      ],
    });
    manager.handle(makeMessage());
    await settle();
    let snap = manager.snapshot()[0]!;
    expect(snap.awaitingReply).toBe(true); // turn finished, user has not replied
    expect(snap.costUsd).toBeCloseTo(1.25);
    expect(snap.turns).toBe(1);
    expect(manager.stats()).toEqual({ spendUsd: 1.25, turnsCompleted: 1 });

    manager.handle(makeMessage({ text: 'follow up' }));
    await settle();
    snap = manager.snapshot()[0]!;
    expect(snap.turns).toBe(2);
    expect(snap.costUsd).toBeCloseTo(2.5);
    expect(manager.stats().turnsCompleted).toBe(2);
  });

  it('clears awaitingReply the moment a user message arrives', async () => {
    const { manager } = setup({ delayMs: 30 });
    manager.handle(makeMessage());
    await settle(200);
    expect(manager.snapshot()[0]!.awaitingReply).toBe(true);
    manager.handle(makeMessage({ text: 'next' }));
    expect(manager.snapshot()[0]!.awaitingReply).toBe(false);
    await settle(300);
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
