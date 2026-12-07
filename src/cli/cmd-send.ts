import { ipcRequest, type SendResult } from '../status/ipc.js';

/**
 * Runs inside an agent session (`node "$CODEMUX_CLI" send "..."`): posts a
 * note into the session's chat thread; a leading "@<agent>" hands the work
 * to that agent. The thread identity comes from environment variables the
 * daemon injects into every session.
 */
export async function cmdSend(text: string): Promise<void> {
  const threadKey = process.env.CODEMUX_THREAD_KEY;
  const from = process.env.CODEMUX_AGENT;
  if (!threadKey || !from) {
    console.error(
      'codemux send only works inside a codemux agent session (CODEMUX_THREAD_KEY / CODEMUX_AGENT are not set).',
    );
    process.exit(1);
  }
  let res: SendResult;
  try {
    res = await ipcRequest<SendResult>(
      { op: 'send', threadKey, from, text },
      process.env.CODEMUX_SOCKET || undefined,
    );
  } catch (err) {
    console.error(`could not reach the codemux daemon: ${(err as Error).message}`);
    process.exit(1);
  }
  if (!res.ok) {
    console.error(res.error ?? 'send failed');
    process.exit(1);
  }
  console.log('sent');
}
