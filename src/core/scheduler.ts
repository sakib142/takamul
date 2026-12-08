import { Cron } from 'croner';
import type { ScheduleConfig } from '../config/schema.js';

export interface ScheduledDispatch {
  name: string;
  thread: string;
  prompt: string;
  agent?: string;
  cwd?: string;
}

interface Logger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

/**
 * Cron-driven tasks: each schedule posts its prompt into a stable thread
 * (`sched-<name>`), so successive runs share one resumable agent session
 * and show up in the Flight Log like any other conversation.
 */
export class Scheduler {
  private jobs: Cron[] = [];

  constructor(
    private readonly schedules: ScheduleConfig[],
    private readonly dispatch: (d: ScheduledDispatch) => void,
    private readonly log: Logger,
    private readonly resolveCwd: (projectOrPath: string) => string | undefined,
  ) {}

  /** Validate every cron expression; returns error strings (empty = ok). */
  validate(): string[] {
    const errors: string[] = [];
    for (const s of this.schedules) {
      try {
        new Cron(s.cron, { paused: true }, () => {}).stop();
      } catch (err) {
        errors.push(`schedule "${s.name}": invalid cron "${s.cron}" (${(err as Error).message})`);
      }
      if (s.project && !this.resolveCwd(s.project)) {
        errors.push(`schedule "${s.name}": unknown project or disallowed path "${s.project}"`);
      }
    }
    return errors;
  }

  start(): void {
    for (const s of this.schedules) {
      const job = new Cron(s.cron, () => this.fire(s));
      this.jobs.push(job);
      this.log.info(
        { schedule: s.name, cron: s.cron, next: job.nextRun()?.toISOString() },
        'schedule armed',
      );
    }
  }

  /** Fire one schedule immediately (CLI `codemux trigger <name>`, tests). */
  runNow(name: string): boolean {
    const s = this.schedules.find((x) => x.name === name);
    if (!s) return false;
    this.fire(s);
    return true;
  }

  names(): string[] {
    return this.schedules.map((s) => s.name);
  }

  stop(): void {
    for (const j of this.jobs) j.stop();
    this.jobs = [];
  }

  private fire(s: ScheduleConfig): void {
    this.dispatch({
      name: s.name,
      thread: `sched-${s.name}`,
      prompt: s.prompt,
      agent: s.agent,
      cwd: s.project ? this.resolveCwd(s.project) : undefined,
    });
  }
}
