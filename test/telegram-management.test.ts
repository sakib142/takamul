import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccessStore } from '../src/core/access-store.js';
import { decideTelegramManagement } from '../src/core/telegram-management.js';
import type { IncomingMessage, MessageKind } from '../src/core/types.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'takamul-mgmt-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});
const store = () => new AccessStore(join(dir, 'a.json'));

function msg(text: string, userId = '100', kind: MessageKind = 'dm'): IncomingMessage {
  return {
    threadKey: `telegram:${userId}`,
    threadRef: { platform: 'telegram', chatId: Number(userId) },
    platform: 'telegram',
    userId,
    channelId: userId,
    text,
    kind,
  };
}

describe('decideTelegramManagement', () => {
  it('falls through for ordinary messages', () => {
    expect(decideTelegramManagement(msg('hello'), store()).kind).toBe('none');
  });

  it('claims admin when a DM matches the armed code', () => {
    const s = store();
    const code = s.arm(1000);
    const action = decideTelegramManagement(msg(code, '42'), s, 1000);
    expect(action.kind).toBe('paired');
    expect(s.isAdmin('42')).toBe(true);
  });

  it('does not let a group message claim identity', () => {
    const s = store();
    const code = s.arm(1000);
    const action = decideTelegramManagement(msg(code, '42', 'mention'), s, 1000);
    expect(action.kind).toBe('none');
    expect(s.isAdmin('42')).toBe(false);
  });

  it('rejects /grant from a non-admin', () => {
    const s = store();
    const action = decideTelegramManagement(msg('/grant 200'), s);
    expect(action.kind).toBe('denied');
    expect(s.isAllowed('200')).toBe(false);
  });

  it('an admin can /grant and /revoke a user', () => {
    const s = store();
    s.addAdmin('100');
    const g = decideTelegramManagement(msg('/grant 200'), s);
    expect(g.kind).toBe('grant');
    expect(s.isAllowed('200')).toBe(true);
    const r = decideTelegramManagement(msg('/revoke 200'), s);
    expect(r.kind).toBe('revoke');
    expect(s.isAllowed('200')).toBe(false);
  });

  it('refuses to revoke an admin and says so', () => {
    const s = store();
    s.addAdmin('100');
    s.addAdmin('300');
    const r = decideTelegramManagement(msg('/revoke 300'), s);
    expect(r.kind).toBe('revoke');
    if (r.kind !== 'none') expect(r.reply).toMatch(/cannot revoke an admin/i);
    expect(s.isAdmin('300')).toBe(true);
  });

  it('handles negative ids (group ids) in grant', () => {
    const s = store();
    s.addAdmin('100');
    const action = decideTelegramManagement(msg('/grant -4567'), s);
    expect(action.kind).toBe('grant');
    expect(s.isAllowed('-4567')).toBe(true);
  });
});
