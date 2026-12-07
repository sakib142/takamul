import { createServer, createConnection, type Server } from 'node:net';
import { existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DaemonStatus } from '../core/types.js';

export function defaultSocketPath(): string {
  const xdg = process.env.XDG_STATE_HOME;
  const base = xdg && xdg.trim() !== '' ? xdg : join(homedir(), '.local', 'state');
  return join(base, 'codemux', 'daemon.sock');
}

/** Serve the daemon's status snapshot over a unix socket for `codemux status`. */
export function startStatusServer(
  getStatus: () => DaemonStatus,
  socketPath: string = defaultSocketPath(),
): Server {
  mkdirSync(dirname(socketPath), { recursive: true });
  if (existsSync(socketPath)) unlinkSync(socketPath); // stale socket from a crash
  const server = createServer((conn) => {
    conn.end(JSON.stringify(getStatus()));
  });
  server.listen(socketPath);
  return server;
}

export function queryStatus(
  socketPath: string = defaultSocketPath(),
  timeoutMs = 2000,
): Promise<DaemonStatus> {
  return new Promise((resolve, reject) => {
    const conn = createConnection(socketPath);
    let data = '';
    const timer = setTimeout(() => {
      conn.destroy();
      reject(new Error('status request timed out'));
    }, timeoutMs);
    conn.on('data', (chunk) => (data += chunk.toString()));
    conn.on('end', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(data) as DaemonStatus);
      } catch (err) {
        reject(err as Error);
      }
    });
    conn.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}
