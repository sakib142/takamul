import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccessStore, PAIRING_TTL_MS } from '../src/core/access-store.js';

let dir: string;
const storePath = () => join(dir, 'access.json');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'takamul-access-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('AccessStore grant/revoke', () => {
  it('grants and revokes a user', () => {
    const s = new AccessStore(storePath());
    expect(s.isAllowed('100')).toBe(false);
    expect(s.grant('100').ok).toBe(true);
    expect(s.isAllowed('100')).toBe(true);
    expect(s.revoke('100').ok).toBe(true);
    expect(s.isAllowed('100')).toBe(false);
  });

  it('refuses to revoke an admin', () => {
    const s = new AccessStore(storePath());
    s.addAdmin('7');
    const res = s.revoke('7');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/admin/i);
    expect(s.isAdmin('7')).toBe(true);
  });

  it('reports revoking an ungranted user as a no-op failure', () => {
    const s = new AccessStore(storePath());
    expect(s.revoke('999').ok).toBe(false);
  });

  it('an admin is implicitly allowed', () => {
    const s = new AccessStore(storePath());
    s.addAdmin('7');
    expect(s.isAllowed('7')).toBe(true);
  });
});

describe('AccessStore persistence', () => {
  it('round-trips admins and grants across instances', () => {
    const a = new AccessStore(storePath());
    a.addAdmin('1');
    a.grant('2');
    const b = new AccessStore(storePath());
    expect(b.isAdmin('1')).toBe(true);
    expect(b.isAllowed('2')).toBe(true);
    expect(b.isAdmin('2')).toBe(false);
  });

  it('a corrupt store is not fatal', () => {
    const p = storePath();
    const a = new AccessStore(p);
    a.grant('5');
    // clobber with junk, then reload
    writeFileSync(p, 'not json');
    const b = new AccessStore(p);
    expect(b.isAllowed('5')).toBe(false); // falls back to empty, no throw
  });
});

describe('AccessStore pairing challenge', () => {
  it('claims admin with the armed code, exactly once', () => {
    const s = new AccessStore(storePath());
    const t = 1000;
    const code = s.arm(t);
    expect(s.pairingPending(t)).toBe(true);
    expect(s.tryClaim('42', 'wrong', t)).toBe(false);
    expect(s.isAdmin('42')).toBe(false);
    expect(s.tryClaim('42', code, t)).toBe(true);
    expect(s.isAdmin('42')).toBe(true);
    // consumed: a second claim with the same code fails
    expect(s.tryClaim('43', code, t)).toBe(false);
    expect(s.isAdmin('43')).toBe(false);
  });

  it('rejects an expired code', () => {
    const s = new AccessStore(storePath());
    const code = s.arm(1000);
    const late = 1000 + PAIRING_TTL_MS + 1;
    expect(s.pairingPending(late)).toBe(false);
    expect(s.tryClaim('42', code, late)).toBe(false);
  });

  it('arming replaces a previous challenge', () => {
    const s = new AccessStore(storePath());
    const first = s.arm(1000);
    const second = s.arm(1000);
    expect(first).not.toBe(second);
    expect(s.tryClaim('42', first, 1000)).toBe(false);
    expect(s.tryClaim('42', second, 1000)).toBe(true);
  });
});
