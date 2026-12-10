import { queryStatus } from '../status/ipc.js';

function fmtDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export async function cmdStatus(): Promise<void> {
  let status;
  try {
    status = await queryStatus();
  } catch {
    console.error('daemon is not running (no status socket). Start it with "takamul start".');
    process.exit(1);
  }

  console.log(`takamul daemon  pid ${status.pid}  up ${fmtDuration(status.uptimeMs)}`);
  if (status.connectors && status.connectors.length > 0) {
    console.log('connectors:');
    for (const c of status.connectors) {
      const inbound = c.lastInboundAt ? `  last-msg:${fmtDuration(Date.now() - c.lastInboundAt)} ago` : '';
      const detail = c.detail ? `  (${c.detail})` : '';
      console.log(`  ${c.platform.padEnd(10)} ${c.state}${inbound}${detail}`);
    }
  } else {
    console.log(`platforms: ${status.platforms.join(', ') || 'none'}`);
  }
  if (status.sessions.length === 0) {
    console.log('sessions: none');
    return;
  }
  console.log('sessions:');
  for (const s of status.sessions) {
    const queue = s.queuedMessages > 0 ? `  queued:${s.queuedMessages}` : '';
    console.log(
      `  ${s.state.padEnd(8)} ${s.agent.padEnd(10)} ${s.threadKey}  cwd:${s.cwd}  idle:${fmtDuration(s.idleMs)}${queue}`,
    );
  }
}
