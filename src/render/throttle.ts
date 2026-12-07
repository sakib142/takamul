/**
 * Trailing-edge throttle for live message edits.
 *
 * Guarantees: at most one run() per minIntervalMs, the latest payload always
 * wins, and flush() forces the newest payload out immediately (used for the
 * final edit of a turn). Runs never overlap.
 */
export class EditThrottle {
  private pending: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastRunAt = 0;
  private running: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    private readonly minIntervalMs: number,
    private readonly run: (text: string) => Promise<void>,
    private readonly onError: (err: Error) => void = () => {},
  ) {}

  /** Queue the newest full text; earlier queued text is superseded. */
  schedule(text: string): void {
    if (this.closed) return;
    this.pending = text;
    if (this.timer) return;
    const wait = Math.max(0, this.lastRunAt + this.minIntervalMs - Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.fire();
    }, wait);
  }

  /** Push the newest text out now (await any in-flight run first). */
  async flush(text?: string): Promise<void> {
    if (text !== undefined) this.pending = text;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    await this.fire();
    await this.running;
  }

  /** Stop scheduling; pending text is dropped. */
  close(): void {
    this.closed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pending = null;
  }

  private async fire(): Promise<void> {
    if (this.pending === null) return;
    const text = this.pending;
    this.pending = null;
    this.lastRunAt = Date.now();
    this.running = this.running
      .then(() => this.run(text))
      .catch((err) => this.onError(err as Error));
    await this.running;
    // A newer payload may have arrived while running; reschedule it.
    if (this.pending !== null && !this.timer && !this.closed) {
      this.schedule(this.pending);
    }
  }
}
