import { describe, expect, it } from 'vitest';
import { collectTree, killOrder, SpawnMutex } from '../src/agent/proc-tree.js';

describe('killOrder', () => {
  it('returns descendants leaf-first with the root last', () => {
    // 100 ─┬─ 200 ─── 400
    //      └─ 300
    const tree = new Map<number, number[]>([
      [100, [200, 300]],
      [200, [400]],
      [300, []],
      [400, []],
    ]);
    const order = killOrder(tree, 100);
    expect(order[order.length - 1]).toBe(100); // root dies last
    expect(order.indexOf(400)).toBeLessThan(order.indexOf(200)); // child before parent
    expect(new Set(order)).toEqual(new Set([100, 200, 300, 400]));
  });

  it('handles a lone root with no children', () => {
    expect(killOrder(new Map([[7, []]]), 7)).toEqual([7]);
  });

  it('does not loop forever on a cycle', () => {
    const tree = new Map<number, number[]>([
      [1, [2]],
      [2, [1]],
    ]);
    expect(() => killOrder(tree, 1)).not.toThrow();
  });
});

describe('collectTree', () => {
  it('walks the whole tree via the injected child lister', async () => {
    const kids: Record<number, number[]> = { 10: [11, 12], 11: [13], 12: [], 13: [] };
    const map = await collectTree(10, async (pid) => kids[pid] ?? []);
    expect(map.get(10)).toEqual([11, 12]);
    expect(map.get(11)).toEqual([13]);
    expect([...map.keys()].sort((a, b) => a - b)).toEqual([10, 11, 12, 13]);
  });

  it('tolerates a cycle without hanging', async () => {
    const kids: Record<number, number[]> = { 1: [2], 2: [1] };
    const map = await collectTree(1, async (pid) => kids[pid] ?? []);
    expect([...map.keys()].sort()).toEqual([1, 2]);
  });
});

describe('SpawnMutex', () => {
  it('serializes critical sections in acquisition order', async () => {
    const mutex = new SpawnMutex();
    const log: string[] = [];
    const run = async (tag: string) => {
      const unlock = await mutex.lock();
      log.push(`${tag}:enter`);
      await new Promise((r) => setTimeout(r, 5));
      log.push(`${tag}:exit`);
      unlock();
    };
    await Promise.all([run('a'), run('b'), run('c')]);
    // No interleaving: every enter is immediately followed by its own exit.
    expect(log).toEqual(['a:enter', 'a:exit', 'b:enter', 'b:exit', 'c:enter', 'c:exit']);
  });

  it('unlock is idempotent', async () => {
    const mutex = new SpawnMutex();
    const unlock = await mutex.lock();
    unlock();
    unlock(); // must not throw or double-release
    const unlock2 = await mutex.lock();
    expect(typeof unlock2).toBe('function');
    unlock2();
  });
});
