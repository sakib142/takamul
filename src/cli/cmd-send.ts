import { ipcRequest, type SendResult } from '../status/ipc.js';

/**
 * Runs inside an agent session (`node "$TAKAMUL_CLI" send "..."`): posts a
 * note into the session's chat thread; a leading "@<agent>" hands the work
 * to that agent. The thread identity comes from environment variables the
 * daemon injects into every session.
 */
export async function cmdSend(text: string): Promise<void> {
  const threadKey = process.env.TAKAMUL_THREAD_KEY;
  const from = process.env.TAKAMUL_AGENT;
  if (!threadKey || !from) {
    console.error(
      'takamul send only works inside a takamul agent session (TAKAMUL_THREAD_KEY / TAKAMUL_AGENT are not set).',
    );
    process.exit(1);
  }
  let res: SendResult;
  try {
    res = await ipcRequest<SendResult>(
      { op: 'send', threadKey, from, text },
      process.env.TAKAMUL_SOCKET || undefined,
    );
  } catch (err) {
    console.error(`could not reach the takamul daemon: ${(err as Error).message}`);
    process.exit(1);
  }
  if (!res.ok) {
    console.error(res.error ?? 'send failed');
    process.exit(1);
  }
  console.log('sent');
}
