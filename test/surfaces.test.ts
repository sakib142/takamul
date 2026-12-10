import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config/loader.js';
import { isAuthorized } from '../src/connectors/web.js';
import { blockRows, classifyEvent, entryToText, isFinal } from '../src/cli/cmd-chat.js';
import { previewOf } from '../src/connectors/web.js';

function writeConfig(obj: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-cfg-'));
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify(obj), { mode: 0o600 });
  return path;
}

describe('LAN exposure rules', () => {
  const base = (web: Record<string, unknown>) => ({
    agent: { allowedWorkdirs: ['/tmp'] },
    web,
  });

  it('requires a token for non-loopback hosts', () => {
    expect(() => loadConfig(writeConfig(base({ host: '0.0.0.0' })))).toThrow(ConfigError);
  });

  it('accepts non-loopback hosts with a token, warning loudly', () => {
    const { config, warnings } = loadConfig(
      writeConfig(base({ host: '0.0.0.0', token: 'supersecret' })),
    );
    expect(config.web?.host).toBe('0.0.0.0');
    expect(warnings.some((w) => w.includes('reachable on the network'))).toBe(true);
  });

  it('needs no token on loopback (back-compat)', () => {
    const { config } = loadConfig(writeConfig(base({})));
    expect(config.web?.host).toBe('127.0.0.1');
    expect(config.web?.token).toBeUndefined();
  });
});

describe('isAuthorized', () => {
  it('passes everything when no token is configured', () => {
    expect(isAuthorized(undefined, null, undefined)).toBe(true);
  });
  it('accepts a matching bearer header or query token', () => {
    expect(isAuthorized('Bearer sekret-token', null, 'sekret-token')).toBe(true);
    expect(isAuthorized(undefined, 'sekret-token', 'sekret-token')).toBe(true);
  });
  it('rejects missing or wrong tokens', () => {
    expect(isAuthorized(undefined, null, 'sekret-token')).toBe(false);
    expect(isAuthorized('Bearer nope', null, 'sekret-token')).toBe(false);
    expect(isAuthorized(undefined, 'wrong', 'sekret-token')).toBe(false);
    expect(isAuthorized(undefined, 'sekret-toke', 'sekret-token')).toBe(false); // length mismatch
  });
});

describe('terminal rendering', () => {
  it('renders user and labeled bot entries', () => {
    expect(entryToText({ role: 'user', html: 'hello <b>there</b>' })).toBe('you> hello there');
    expect(
      entryToText({ role: 'bot', html: '<b>claude</b>\n\nAll done\n\n✓ 5s · $0.10' }),
    ).toBe('claude> claude\nclaude> All done\nclaude> ✓ 5s · $0.10');
  });

  it('detects final bot entries by their footers', () => {
    expect(isFinal({ role: 'bot', html: '<b>claude</b>\n\nworking…' })).toBe(false);
    expect(isFinal({ role: 'bot', html: '<b>claude</b>\n\ndone\n\n✓ 5s' })).toBe(true);
    expect(isFinal({ role: 'bot', html: '<b>claude</b>\n\nfailed\n\n✗ interrupted' })).toBe(true);
    expect(isFinal({ role: 'user', html: 'anything' })).toBe(true);
  });
});

describe('chat event classification', () => {
  const none = new Set<number>();

  it('ignores frames for other threads', () => {
    expect(classifyEvent({ op: 'post', thread: 'other', id: 1 }, 't1', none)).toEqual({
      kind: 'ignore',
    });
  });

  it('classifies user posts, final bot entries, and streaming partials', () => {
    expect(
      classifyEvent({ op: 'post', thread: 't1', id: 1, role: 'user', html: 'hi' }, 't1', none).kind,
    ).toBe('user');
    expect(
      classifyEvent(
        { op: 'edit', thread: 't1', id: 2, role: 'bot', html: '<b>claude</b>\n\nok\n\n✓ 5s' },
        't1',
        none,
      ).kind,
    ).toBe('final');
    expect(
      classifyEvent(
        { op: 'edit', thread: 't1', id: 2, role: 'bot', html: '<b>claude</b>\n\npartial ▍' },
        't1',
        none,
      ).kind,
    ).toBe('partial');
  });

  it('treats role-less edit frames as bot streaming (only bot turns edit)', () => {
    expect(
      classifyEvent({ op: 'edit', thread: 't1', id: 3, html: 'partial' }, 't1', none).kind,
    ).toBe('partial');
  });

  it('never reprints an already-printed entry', () => {
    const printed = new Set([5]);
    expect(
      classifyEvent({ op: 'post', thread: 't1', id: 5, role: 'user', html: 'hi' }, 't1', printed),
    ).toEqual({ kind: 'ignore' });
  });

  it('surfaces meta renames and closes', () => {
    expect(classifyEvent({ op: 'meta', thread: 't1', name: 'Dev Squad' }, 't1', none)).toEqual({
      kind: 'meta',
      name: 'Dev Squad',
      archived: undefined,
    });
    expect(classifyEvent({ op: 'meta', thread: 't1', archived: true }, 't1', none)).toEqual({
      kind: 'meta',
      name: undefined,
      archived: true,
    });
  });
});

describe('blockRows', () => {
  it('counts one row per short line and extra rows for wrapped lines', () => {
    expect(blockRows('a\nb\nc', 80)).toBe(3);
    expect(blockRows('x'.repeat(100), 80)).toBe(2);
    expect(blockRows('', 80)).toBe(1); // an empty text still occupies its line
  });
});

describe('previewOf', () => {
  it('shows what the agent said, not the tools it ran', () => {
    const entry = '<b>claude</b>\n⚙︎ Bash: cd /tmp && ls\n⚙︎ Edit: /tmp/a.ts\nI removed French and German.\n✓ 26s · $0.12';
    expect(previewOf(entry)).toBe('claude I removed French and German. ✓ 26s · $0.12');
  });

  it('falls back to the raw text when a turn is only tool lines', () => {
    expect(previewOf('⚙︎ Bash: npm test')).toContain('Bash: npm test');
  });

  it('caps the preview length', () => {
    expect(previewOf('x'.repeat(400)).length).toBe(120);
  });
});
