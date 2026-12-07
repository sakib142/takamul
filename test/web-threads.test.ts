import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { slugName, WebThreadStore } from '../src/connectors/web-threads.js';

function tempPath(): string {
  return join(mkdtempSync(join(tmpdir(), 'cmx-wt-')), 'threads.json');
}

describe('slugName', () => {
  it('slugs a first message into a short name', () => {
    expect(slugName('Add an exportCsv() function, with tests!')).toBe(
      'add-an-exportcsv-function-with-t',
    );
  });
  it('falls back for empty input', () => {
    expect(slugName('!!!')).toBe('session');
  });
});

describe('WebThreadStore', () => {
  it('names threads from the first user entry and orders by activity', () => {
    const store = new WebThreadStore(tempPath());
    store.append('t1', { id: store.allocateEntryId(), role: 'user', html: 'Fix the login bug', ts: 1 });
    store.append('t2', { id: store.allocateEntryId(), role: 'user', html: 'Write docs', ts: 2 });
    expect(store.get('t1')?.name).toBe('fix-the-login-bug');
    expect(store.list().map((t) => t.id)).toEqual(['t2', 't1']);
  });

  it('edits entries in place', () => {
    const store = new WebThreadStore(tempPath());
    const id = store.allocateEntryId();
    store.append('t1', { id, role: 'bot', html: 'working…', ts: 1 });
    store.edit('t1', id, 'done ✓');
    expect(store.get('t1')?.entries[0]?.html).toBe('done ✓');
  });

  it('persists across restarts', () => {
    const path = tempPath();
    const a = new WebThreadStore(path);
    a.append('t1', { id: a.allocateEntryId(), role: 'user', html: 'Hello there', ts: 5 });
    a.flush();
    const b = new WebThreadStore(path);
    expect(b.get('t1')?.entries).toHaveLength(1);
    expect(b.get('t1')?.name).toBe('hello-there');
    // Entry ids keep counting instead of colliding.
    expect(b.allocateEntryId()).toBeGreaterThan(1);
  });

  it('bounds entries per thread', () => {
    const store = new WebThreadStore(tempPath(), 5);
    for (let i = 0; i < 9; i++) {
      store.append('t1', { id: store.allocateEntryId(), role: 'bot', html: 'e' + i, ts: i });
    }
    const entries = store.get('t1')!.entries;
    expect(entries).toHaveLength(5);
    expect(entries[0]?.html).toBe('e4');
  });
});
