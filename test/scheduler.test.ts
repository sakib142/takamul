import { describe, expect, it } from 'vitest';
import { Scheduler, type ScheduledDispatch } from '../src/core/scheduler.js';

const silentLog = { info: () => {}, warn: () => {} };

function make(schedules: ConstructorParameters<typeof Scheduler>[0]) {
  const fired: ScheduledDispatch[] = [];
  const scheduler = new Scheduler(
    schedules,
    (d) => fired.push(d),
    silentLog,
    (p) => (p === 'demo' || p === '/tmp/ok' ? '/tmp/ok' : undefined),
  );
  return { scheduler, fired };
}

describe('Scheduler', () => {
  it('fires a schedule on demand with a stable thread and resolved cwd', () => {
    const { scheduler, fired } = make([
      { name: 'standup', cron: '0 9 * * 1-5', prompt: 'summarize yesterday', agent: 'claude', project: 'demo' },
    ]);
    expect(scheduler.runNow('standup')).toBe(true);
    expect(fired).toEqual([
      {
        name: 'standup',
        thread: 'sched-standup',
        prompt: 'summarize yesterday',
        agent: 'claude',
        cwd: '/tmp/ok',
      },
    ]);
    expect(scheduler.runNow('ghost')).toBe(false);
  });

  it('validates cron expressions and projects', () => {
    const { scheduler } = make([
      { name: 'ok', cron: '*/5 * * * *', prompt: 'p' },
      { name: 'badcron', cron: 'not a cron', prompt: 'p' },
      { name: 'badproj', cron: '0 0 * * *', prompt: 'p', project: 'nope' },
    ]);
    const errors = scheduler.validate();
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('badcron');
    expect(errors[1]).toContain('badproj');
  });

  it('arms and stops cron jobs without firing early', async () => {
    const { scheduler, fired } = make([
      { name: 'later', cron: '0 0 1 1 *', prompt: 'p' }, // far future
    ]);
    scheduler.start();
    await new Promise((r) => setTimeout(r, 50));
    scheduler.stop();
    expect(fired).toHaveLength(0);
    expect(scheduler.names()).toEqual(['later']);
  });
});
