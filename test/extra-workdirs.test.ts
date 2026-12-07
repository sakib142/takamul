import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ExtraWorkdirs } from '../src/core/extra-workdirs.js';
import { listFolders } from '../src/connectors/web.js';

function tempStore(): string {
  return join(mkdtempSync(join(tmpdir(), 'cmx-xw-')), 'extra.json');
}

describe('ExtraWorkdirs', () => {
  it('grants existing directories and rejects files and missing paths', () => {
    const xw = new ExtraWorkdirs(tempStore());
    const dir = mkdtempSync(join(tmpdir(), 'cmx-grant-'));
    const file = join(dir, 'f.txt');
    writeFileSync(file, 'x');
    expect(xw.grant(dir)).toEqual({ ok: true, path: dir });
    expect(xw.grant(file).ok).toBe(false);
    expect(xw.grant(join(dir, 'missing')).ok).toBe(false);
  });

  it('persists grants and dedupes', () => {
    const path = tempStore();
    const dir = mkdtempSync(join(tmpdir(), 'cmx-grant-'));
    const a = new ExtraWorkdirs(path);
    a.grant(dir);
    a.grant(dir);
    expect(a.list()).toEqual([dir]);
    const b = new ExtraWorkdirs(path);
    expect(b.list()).toEqual([dir]);
  });

  it('merges into a live allowlist without duplicating', () => {
    const xw = new ExtraWorkdirs(tempStore());
    const dir = mkdtempSync(join(tmpdir(), 'cmx-grant-'));
    xw.grant(dir);
    const allowlist = ['/tmp', dir];
    xw.mergeInto(allowlist);
    expect(allowlist).toEqual(['/tmp', dir]);
    const fresh = ['/tmp'];
    xw.mergeInto(fresh);
    expect(fresh).toEqual(['/tmp', dir]);
  });
});

describe('listFolders', () => {
  it('lists subdirectories with repo flags, skipping hidden and noise dirs', () => {
    const base = mkdtempSync(join(tmpdir(), 'cmx-ls-'));
    mkdirSync(join(base, 'plain'));
    mkdirSync(join(base, 'repo', '.git'), { recursive: true });
    mkdirSync(join(base, '.hidden'));
    mkdirSync(join(base, 'node_modules'));
    writeFileSync(join(base, 'file.txt'), 'x');
    const dirs = listFolders(base);
    expect(dirs.map((d) => d.name)).toEqual(['plain', 'repo']);
    expect(dirs.find((d) => d.name === 'repo')?.isRepo).toBe(true);
    expect(dirs.find((d) => d.name === 'plain')?.isRepo).toBe(false);
  });

  it('returns empty for unreadable paths', () => {
    expect(listFolders('/nonexistent-dir-xyz')).toEqual([]);
  });
});
