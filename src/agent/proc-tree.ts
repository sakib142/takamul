import { execFile } from 'node:child_process';

/**
 * Kill the process tree a turn spawned. The Claude Agent SDK runs its engine as
 * a direct child of the daemon and, on abort, signals only that engine's PID —
 * so a long-running grandchild (a `npm run dev` the agent started) can be
 * orphaned and keep holding its port. We capture the engine PID per turn and,
 * when the turn is stopped, tear down the whole subtree ourselves. POSIX only;
 * on Windows the SDK's own teardown is left to do the job.
 */

/** Direct children of `pid` via pgrep. Empty on any error (no children, no pgrep). */
export function listChildren(pid: number): Promise<number[]> {
  return new Promise((resolve) => {
    execFile('pgrep', ['-P', String(pid)], { timeout: 2000 }, (_err, stdout) => {
      if (!stdout) return resolve([]);
      resolve(
        stdout
          .split('\n')
          .map((l) => Number(l.trim()))
          .filter((n) => Number.isInteger(n) && n > 1),
      );
    });
  });
}

/** Build the full descendant map of `root` (root included as a key). */
export async function collectTree(
  root: number,
  children: (pid: number) => Promise<number[]> = listChildren,
): Promise<Map<number, number[]>> {
  const map = new Map<number, number[]>();
  const seen = new Set<number>([root]);
  const queue = [root];
  while (queue.length) {
    const pid = queue.shift()!;
    const kids = await children(pid);
    map.set(pid, kids);
    for (const k of kids) {
      if (!seen.has(k)) {
        seen.add(k);
        queue.push(k);
      }
    }
  }
  return map;
}

/**
 * Leaf-first kill order for a descendant map: deepest processes first so a
 * parent can't respawn or reparent a child before we reach it. `root` is
 * returned last. Pure — exported for tests.
 */
export function killOrder(children: Map<number, number[]>, root: number): number[] {
  const order: number[] = [];
  const visit = (pid: number, depth: number): void => {
    if (depth > 64) return; // cycle guard; real trees are shallow
    for (const c of children.get(pid) ?? []) visit(c, depth + 1);
    order.push(pid);
  };
  visit(root, 0);
  return order;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function signal(pid: number, sig: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, sig);
    return true;
  } catch {
    return false;
  }
}

/**
 * SIGTERM the whole subtree rooted at `root`, then SIGKILL anything still
 * alive after `graceMs`. No-op for pids we must never touch. Best effort:
 * never throws.
 */
export async function reapTree(
  root: number | undefined,
  log?: { warn(o: unknown, m?: string): void },
  graceMs = 2000,
): Promise<void> {
  if (process.platform === 'win32') return;
  if (!root || root <= 1 || root === process.pid) return;
  try {
    const tree = await collectTree(root);
    const order = killOrder(tree, root);
    for (const pid of order) signal(pid, 'SIGTERM');
    await wait(graceMs);
    for (const pid of order) {
      if (signal(pid, 0)) signal(pid, 'SIGKILL');
    }
  } catch (err) {
    log?.warn({ err: (err as Error).message, root }, 'process-tree reap failed');
  }
}

/**
 * Serializes the brief window between snapshotting the daemon's children and
 * identifying the newly spawned engine, so two turns starting at once can't
 * mis-attribute each other's engine PID. A stuck startup can't hold it forever —
 * callers release on a timeout.
 */
export class SpawnMutex {
  private tail: Promise<void> = Promise.resolve();

  async lock(): Promise<() => void> {
    let release!: () => void;
    const next = new Promise<void>((r) => (release = r));
    const prev = this.tail;
    this.tail = this.tail.then(() => next);
    await prev;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        release();
      }
    };
  }
}
