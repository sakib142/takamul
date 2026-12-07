import { resolve } from 'node:path';
import { ClaudeCodeRunner } from '../agent/claude-code-runner.js';

/**
 * Hidden debug command: run one agent turn without any chat platform and
 * print the normalized event stream. Used to verify the runner and session
 * resume in isolation (`codemux run -C ~/proj "list the files here"`).
 */
export async function cmdRun(
  prompt: string,
  opts: { cwd?: string; resume?: string; permissionMode?: string },
): Promise<void> {
  const runner = new ClaudeCodeRunner();
  await runner.preflight();

  const abort = new AbortController();
  process.on('SIGINT', () => abort.abort());

  const events = runner.run({
    prompt,
    cwd: resolve(opts.cwd ?? process.cwd()),
    resumeSessionId: opts.resume,
    permissionMode: opts.permissionMode ?? 'acceptEdits',
    allowDangerous: false,
    abort: abort.signal,
  });

  for await (const ev of events) {
    switch (ev.type) {
      case 'session':
        console.log(`[session] ${ev.sessionId}`);
        break;
      case 'text':
        process.stdout.write(ev.delta);
        break;
      case 'tool':
        console.log(`\n[tool] ${ev.summary}`);
        break;
      case 'result':
        console.log(
          `\n[result] ${ev.ok ? 'ok' : `failed: ${ev.error}`} (${Math.round(ev.durationMs / 1000)}s${
            ev.costUsd !== undefined ? `, $${ev.costUsd.toFixed(4)}` : ''
          })`,
        );
        process.exit(ev.ok ? 0 : 1);
    }
  }
}
