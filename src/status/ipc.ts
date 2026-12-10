import { createServer, createConnection, type Server } from 'node:net';
import { existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DaemonStatus } from '../core/types.js';

export function defaultSocketPath(): string {
  const xdg = process.env.XDG_STATE_HOME;
  const base = xdg && xdg.trim() !== '' ? xdg : join(homedir(), '.local', 'state');
  return join(base, 'takamul', 'daemon.sock');
}

export interface StatusRequest {
  op: 'status';
}

/** An agent session (or tool) posting into its thread, possibly mentioning another agent. */
export interface SendRequest {
  op: 'send';
  threadKey: string;
  from: string;
  text: string;
}

export interface TriggerRequest {
  op: 'trigger';
  name: string;
}

/** Arm a one-time Telegram pairing challenge; the daemon returns the code to display. */
export interface PairRequest {
  op: 'pair';
}

export type IpcRequest = StatusRequest | SendRequest | TriggerRequest | PairRequest;

export interface SendResult {
  ok: boolean;
  error?: string;
}

export interface PairResult {
  ok: boolean;
  code?: string;
  error?: string;
}

export interface IpcHandlers {
  status: () => DaemonStatus;
  send: (req: SendRequest) => Promise<SendResult>;
  trigger?: (name: string) => SendResult;
  pair?: () => PairResult;
}

/**
 * JSON-lines request/response over a unix socket: one request per
 * connection, one JSON response, then the server closes the stream.
 * Serves `takamul status` and in-session `takamul send`.
 */
export function startIpcServer(
  handlers: IpcHandlers,
  socketPath: string = defaultSocketPath(),
): Server {
  mkdirSync(dirname(socketPath), { recursive: true });
  if (existsSync(socketPath)) unlinkSync(socketPath); // stale socket from a crash
  const server = createServer((conn) => {
    let buf = '';
    const respond = (payload: unknown) => conn.end(JSON.stringify(payload));
    conn.on('data', (chunk) => {
      buf += chunk.toString();
      const nl = buf.indexOf('\n');
      if (nl === -1) return;
      void (async () => {
        try {
          const req = JSON.parse(buf.slice(0, nl)) as IpcRequest;
          if (req.op === 'status') respond(handlers.status());
          else if (req.op === 'send') respond(await handlers.send(req));
          else if (req.op === 'trigger')
            respond(handlers.trigger?.(req.name) ?? { ok: false, error: 'not supported' });
          else if (req.op === 'pair')
            respond(handlers.pair?.() ?? { ok: false, error: 'not supported' });
          else respond({ ok: false, error: 'unknown op' });
        } catch (err) {
          respond({ ok: false, error: (err as Error).message });
        }
      })();
    });
    conn.on('error', () => conn.destroy());
  });
  server.listen(socketPath);
  return server;
}

export function ipcRequest<T>(
  req: IpcRequest,
  socketPath: string = defaultSocketPath(),
  timeoutMs = 5000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const conn = createConnection(socketPath);
    let data = '';
    const timer = setTimeout(() => {
      conn.destroy();
      reject(new Error('IPC request timed out'));
    }, timeoutMs);
    conn.on('connect', () => conn.write(JSON.stringify(req) + '\n'));
    conn.on('data', (chunk) => (data += chunk.toString()));
    conn.on('end', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(data) as T);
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

export function queryStatus(socketPath?: string): Promise<DaemonStatus> {
  return ipcRequest<DaemonStatus>({ op: 'status' }, socketPath);
}
