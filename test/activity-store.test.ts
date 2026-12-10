import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ActivityStore, isCommandText, platformOf } from '../src/core/activity-store.js';
import { slugName, stripHtml } from '../src/core/text.js';

let dir: string;
const storePath = () => join(dir, 'activity.json');
const entry = (over: Partial<Parameters<ActivityStore['append']>[1]> = {}) => ({
  id: 1,
  role: 'user' as const,
  text: 'hello world',
  dialect: 'html' as const,
  ts: 1000,
  ...over,
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'takamul-activity-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('platformOf', () => {
  it('reads the platform prefix off a threadKey', () => {
    expect(platformOf('web:ab12')).toBe('web');
    expect(platformOf('telegram:123')).toBe('telegram');
    expect(platformOf('telegram:123:topic:4')).toBe('telegram');
    expect(platformOf('slack:C1:1712.9')).toBe('slack');
  });
});

describe('text helpers', () => {
  it('strips the rendered html subset', () => {
    expect(stripHtml('hello <b>there</b> &amp; bye')).toBe('hello there & bye');
  });
  it('slugs a first message into a thread name', () => {
    expect(slugName('Add exportCsv function!')).toBe('add-exportcsv-function');
    expect(slugName('   ')).toBe('session');
  });
});

describe('ActivityStore threads', () => {
  it('creates a thread on first append, deriving platform and title', () => {
    const s = new ActivityStore(storePath());
    s.append('telegram:123', entry({ text: 'Fix the login bug' }));
    const t = s.get('telegram:123')!;
    expect(t.platform).toBe('telegram');
    expect(t.title).toBe('fix-the-login-bug');
    expect(t.entries).toHaveLength(1);
  });

  it('records every platform side by side', () => {
    const s = new ActivityStore(storePath());
    s.append('web:a', entry({ ts: 1 }));
    s.append('telegram:9', entry({ ts: 2 }));
    s.append('slack:C1:5', entry({ ts: 3, dialect: 'mrkdwn' }));
    expect(s.listActive().map((t) => t.platform).sort()).toEqual(['slack', 'telegram', 'web']);
  });

  it('names a bot-opened thread from the first user message', () => {
    const s = new ActivityStore(storePath());
    s.append('web:a', entry({ role: 'bot', text: 'starting', ts: 1 }));
    expect(s.get('web:a')!.title).toBe('session');
    s.append('web:a', entry({ id: 2, role: 'user', text: 'run the tests', ts: 2 }));
    expect(s.get('web:a')!.title).toBe('run-the-tests');
  });

  it('a manual rename locks out auto-naming', () => {
    const s = new ActivityStore(storePath());
    s.append('web:a', entry({ role: 'bot', text: 'x' }));
    expect(s.rename('web:a', 'Dev Squad')).toBe(true);
    s.append('web:a', entry({ id: 2, role: 'user', text: 'later message' }));
    expect(s.get('web:a')!.title).toBe('Dev Squad');
  });

  it('edits an entry in place', () => {
    const s = new ActivityStore(storePath());
    s.append('web:a', entry({ id: 7, role: 'bot', text: 'partial' }));
    s.edit('web:a', 7, 'final ✓');
    expect(s.get('web:a')!.entries[0]!.text).toBe('final ✓');
  });

  it('archives and reopens on a new user message', () => {
    const s = new ActivityStore(storePath());
    s.append('web:a', entry());
    s.setArchived('web:a', true);
    expect(s.listActive()).toHaveLength(0);
    s.append('web:a', entry({ id: 2, ts: 2 }));
    expect(s.listActive()).toHaveLength(1);
  });

  it('caps entries per thread, dropping the oldest', () => {
    const s = new ActivityStore(storePath(), 3);
    for (let i = 1; i <= 5; i++) s.append('web:a', entry({ id: i, ts: i }));
    const ids = s.get('web:a')!.entries.map((e) => e.id);
    expect(ids).toEqual([3, 4, 5]);
  });

  it('persists and reloads across instances', () => {
    const a = new ActivityStore(storePath());
    a.append('telegram:5', entry({ text: 'remember me' }));
    a.flush();
    const b = new ActivityStore(storePath());
    expect(b.get('telegram:5')!.entries[0]!.text).toBe('remember me');
  });

  it('survives a corrupt store file', () => {
    writeFileSync(storePath(), 'not json');
    const s = new ActivityStore(storePath());
    expect(s.list()).toEqual([]);
  });
});

describe('thread titles track the current task', () => {
  it('retitles on each new instruction, so a long chat shows what it is doing now', () => {
    const s = new ActivityStore(storePath());
    s.append('telegram:9', entry({ id: 1, text: 'Can you give info about the project?', ts: 1 }));
    expect(s.get('telegram:9')!.title).toBe('can-you-give-info-about-the-proj');
    s.append('telegram:9', entry({ id: 2, text: 'Remove the French and German option', ts: 2 }));
    expect(s.get('telegram:9')!.title).toBe('remove-the-french-and-german-opt');
  });

  it('never titles a thread after a housekeeping command', () => {
    const s = new ActivityStore(storePath());
    s.append('telegram:9', entry({ id: 1, text: 'Fix the login bug', ts: 1 }));
    s.append('telegram:9', entry({ id: 2, text: '/cd farm-studio-banner-tool', ts: 2 }));
    s.append('telegram:9', entry({ id: 3, text: '/projects', ts: 3 }));
    s.append('telegram:9', entry({ id: 4, text: 'stop', ts: 4 }));
    expect(s.get('telegram:9')!.title).toBe('fix-the-login-bug');
  });

  it('a command-only thread stays unnamed rather than being called "/projects"', () => {
    const s = new ActivityStore(storePath());
    s.append('telegram:9', entry({ id: 1, text: '/projects', ts: 1 }));
    expect(s.get('telegram:9')!.title).toBe('session');
  });

  it('a manual rename still wins over every later instruction', () => {
    const s = new ActivityStore(storePath());
    s.append('telegram:9', entry({ id: 1, text: 'first task', ts: 1 }));
    s.rename('telegram:9', 'Dev Squad');
    s.append('telegram:9', entry({ id: 2, text: 'a completely different task', ts: 2 }));
    expect(s.get('telegram:9')!.title).toBe('Dev Squad');
  });

  it('bot replies never change the title', () => {
    const s = new ActivityStore(storePath());
    s.append('telegram:9', entry({ id: 1, text: 'build the thing', ts: 1 }));
    s.append('telegram:9', entry({ id: 2, role: 'bot', text: 'all done', ts: 2 }));
    expect(s.get('telegram:9')!.title).toBe('build-the-thing');
  });

  it('backfills a stale title from the latest instruction when the store loads', () => {
    const a = new ActivityStore(storePath());
    a.append('telegram:9', entry({ id: 1, text: 'Can you give info about the project?', ts: 1 }));
    a.append('telegram:9', entry({ id: 2, role: 'bot', text: 'sure', ts: 2 }));
    a.flush();
    // Simulate a store written before titles tracked the current task.
    const raw = JSON.parse(readFileSync(storePath(), 'utf8'));
    raw.threads[0].title = 'an-old-frozen-title';
    raw.threads[0].entries.push({ id: 3, role: 'user', text: 'Remove the French option', dialect: 'html', ts: 3 });
    writeFileSync(storePath(), JSON.stringify(raw));

    const b = new ActivityStore(storePath());
    expect(b.get('telegram:9')!.title).toBe('remove-the-french-option');
  });

  it('leaves a manually renamed thread alone on load', () => {
    const a = new ActivityStore(storePath());
    a.append('telegram:9', entry({ id: 1, text: 'first task', ts: 1 }));
    a.rename('telegram:9', 'Dev Squad');
    a.append('telegram:9', entry({ id: 2, text: 'another task', ts: 2 }));
    a.flush();
    const b = new ActivityStore(storePath());
    expect(b.get('telegram:9')!.title).toBe('Dev Squad');
  });
});

describe('isCommandText', () => {
  it('recognises housekeeping input', () => {
    ['/cd foo', '/projects', '/help', 'stop', 'STOP', 'TAKAMUL-ID-abc123', '  '].forEach((t) => {
      expect(isCommandText(t)).toBe(true);
    });
  });
  it('treats a real instruction as a task', () => {
    expect(isCommandText('Remove the French option')).toBe(false);
    expect(isCommandText('stop the server from crashing')).toBe(false);
  });
});

describe('ActivityStore turn ledger', () => {
  it('records a turn from start to finish with its tools', () => {
    const s = new ActivityStore(storePath());
    const t = s.startTurn({ threadKey: 'telegram:1', agent: 'claude', author: 'Sakib', prompt: 'run tests' });
    expect(t.platform).toBe('telegram');
    s.addTool(t.id, 'Bash: npm test');
    s.addTool(t.id, 'Read: package.json');
    s.finishTurn(t.id, { ok: true, durationMs: 4200, costUsd: 0.12 });
    const [rec] = s.recentTurns();
    expect(rec).toMatchObject({
      agent: 'claude',
      author: 'Sakib',
      prompt: 'run tests',
      ok: true,
      durationMs: 4200,
      costUsd: 0.12,
      tools: ['Bash: npm test', 'Read: package.json'],
    });
  });

  it('records a failed turn with its error', () => {
    const s = new ActivityStore(storePath());
    const t = s.startTurn({ threadKey: 'web:a', agent: 'claude', prompt: 'boom' });
    s.finishTurn(t.id, { ok: false, error: 'interrupted' });
    expect(s.recentTurns()[0]).toMatchObject({ ok: false, error: 'interrupted' });
  });

  it('filters turns by thread and returns newest first', () => {
    const s = new ActivityStore(storePath());
    const a = s.startTurn({ threadKey: 'web:a', agent: 'claude', prompt: 'one' });
    const b = s.startTurn({ threadKey: 'telegram:2', agent: 'claude', prompt: 'two' });
    s.finishTurn(a.id, { ok: true });
    s.finishTurn(b.id, { ok: true });
    expect(s.recentTurns(10).map((t) => t.prompt)).toEqual(['two', 'one']);
    expect(s.recentTurns(10, 'telegram:2').map((t) => t.prompt)).toEqual(['two']);
  });

  it('truncates a long prompt to a preview', () => {
    const s = new ActivityStore(storePath());
    const t = s.startTurn({ threadKey: 'web:a', agent: 'claude', prompt: 'x'.repeat(500) });
    expect(t.prompt.length).toBe(160);
  });
});

describe('ActivityStore legacy migration', () => {
  it('imports pre-threadKey web transcripts as web:<id>', () => {
    writeFileSync(
      join(dir, 'web-threads.json'),
      JSON.stringify({
        nextId: 42,
        threads: [
          {
            id: 'ab12',
            name: 'old-session',
            nameSource: 'user',
            createdAt: 1,
            lastActivity: 2,
            entries: [{ id: 1, role: 'user', html: 'hi there', ts: 1, author: 'Sakib' }],
          },
        ],
      }),
    );
    const s = new ActivityStore(storePath());
    const t = s.get('web:ab12')!;
    expect(t.platform).toBe('web');
    expect(t.title).toBe('old-session');
    expect(t.titleSource).toBe('user');
    expect(t.entries[0]).toMatchObject({ text: 'hi there', dialect: 'html', author: 'Sakib' });
    expect(s.allocateEntryId()).toBe(42); // id counter carried over
  });

  it('does not import anything when there is no legacy file', () => {
    const s = new ActivityStore(storePath());
    expect(s.list()).toEqual([]);
  });
});
