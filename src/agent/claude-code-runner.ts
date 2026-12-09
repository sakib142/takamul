import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  query,
  type Options,
  type PermissionMode,
  type SDKMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type { AgentEvent, AgentRunner, AgentRunOptions } from '../core/types.js';
import { listChildren, reapTree, SpawnMutex } from './proc-tree.js';

/** Guards engine-PID attribution across turns that start concurrently. */
const spawnMutex = new SpawnMutex();
/** Give up holding the mutex if the engine never announces a session. */
const CAPTURE_TIMEOUT_MS = 8000;

/** Compact one-line summary of a tool invocation for chat activity lines. */
export function summarizeToolUse(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const pick = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const v = i[k];
      if (typeof v === 'string' && v.trim() !== '') return v;
    }
    return undefined;
  };
  const detail =
    pick('command', 'file_path', 'pattern', 'description', 'url', 'prompt') ?? '';
  const trimmed = detail.replace(/\s+/g, ' ').trim();
  const short = trimmed.length > 80 ? trimmed.slice(0, 77) + '…' : trimmed;
  return short ? `${name}: ${short}` : name;
}

export class ClaudeCodeRunner implements AgentRunner {
  async preflight(): Promise<void> {
    // The Agent SDK bundles the Claude Code engine, so there is no separate
    // binary to check. Verify that some credential source is plausible; the
    // definitive check happens on the first turn, whose errors are surfaced
    // in chat.
    const hasApiKey = !!process.env.ANTHROPIC_API_KEY;
    const hasCredentials =
      existsSync(join(homedir(), '.claude', '.credentials.json')) ||
      existsSync(join(homedir(), '.claude.json'));
    if (!hasApiKey && !hasCredentials) {
      throw new Error(
        'No Claude Code credentials found. Log in first (run "claude" once and authenticate) or set ANTHROPIC_API_KEY.',
      );
    }
  }

  async *run(opts: AgentRunOptions): AsyncIterable<AgentEvent> {
    const abortController = new AbortController();
    // The engine PID, once attributed. On stop we tear down its whole subtree
    // (the dev servers/watchers the agent spawned) BEFORE aborting the SDK, so
    // nothing is left orphaned holding a port.
    let enginePid: number | undefined;
    const onAbort = () => {
      void reapTree(enginePid).finally(() => abortController.abort());
    };
    if (opts.abort.aborted) abortController.abort();
    else opts.abort.addEventListener('abort', onAbort, { once: true });

    // Snapshot the daemon's children, then identify the one new child the
    // engine spawns. Serialized so concurrent turns don't claim each other's.
    const unlock = await spawnMutex.lock();
    let captured = false;
    const before = new Set(await listChildren(process.pid));
    const releaseCapture = () => {
      if (!captured) {
        captured = true;
        clearTimeout(captureTimer);
        unlock();
      }
    };
    const captureTimer = setTimeout(releaseCapture, CAPTURE_TIMEOUT_MS);
    const captureEngine = async () => {
      if (captured) return;
      const after = await listChildren(process.pid);
      enginePid = after.find((p) => !before.has(p));
      releaseCapture();
    };

    const options: Options = {
      cwd: opts.cwd,
      permissionMode: opts.permissionMode as PermissionMode,
      abortController,
      includePartialMessages: true,
      ...(opts.model ? { model: opts.model } : {}),
      ...(opts.allowedTools?.length ? { allowedTools: opts.allowedTools } : {}),
      ...(opts.systemPromptAppend
        ? {
            systemPrompt: {
              type: 'preset' as const,
              preset: 'claude_code' as const,
              append: opts.systemPromptAppend,
            },
          }
        : {}),
      ...(opts.env ? { env: { ...process.env, ...opts.env } } : {}),
      ...(opts.resumeSessionId ? { resume: opts.resumeSessionId } : {}),
      ...(opts.allowDangerous ? { allowDangerouslySkipPermissions: true } : {}),
    };

    const started = Date.now();
    let sessionAnnounced = false;
    let sawStreamText = false;
    let sawResult = false;

    try {
      for await (const msg of query({ prompt: opts.prompt, options }) as AsyncIterable<SDKMessage>) {
        const sessionId = (msg as { session_id?: string }).session_id;
        if (!sessionAnnounced && sessionId) {
          sessionAnnounced = true;
          // The engine is spawned and talking by now — attribute its PID.
          await captureEngine();
          yield { type: 'session', sessionId };
        }

        if (msg.type === 'stream_event') {
          if (msg.parent_tool_use_id !== null) continue;
          const event = msg.event as {
            type: string;
            delta?: { type?: string; text?: string };
          };
          if (
            event.type === 'content_block_delta' &&
            event.delta?.type === 'text_delta' &&
            event.delta.text
          ) {
            sawStreamText = true;
            yield { type: 'text', delta: event.delta.text };
          }
        } else if (msg.type === 'assistant') {
          if (msg.parent_tool_use_id !== null) continue;
          for (const block of msg.message.content ?? []) {
            if (block.type === 'tool_use') {
              yield {
                type: 'tool',
                name: block.name,
                summary: summarizeToolUse(block.name, block.input),
              };
            } else if (block.type === 'text' && !sawStreamText && block.text) {
              // Fallback path for engines that ignore includePartialMessages.
              yield { type: 'text', delta: block.text };
            }
          }
        } else if (msg.type === 'result') {
          sawResult = true;
          if (msg.subtype === 'success' && !msg.is_error) {
            yield {
              type: 'result',
              ok: true,
              durationMs: msg.duration_ms,
              costUsd: msg.total_cost_usd,
            };
          } else {
            const error =
              msg.subtype === 'success'
                ? msg.result
                : `turn stopped early (${msg.subtype.replace(/^error_/, '').replace(/_/g, ' ')})`;
            yield {
              type: 'result',
              ok: false,
              durationMs: msg.duration_ms,
              costUsd: msg.total_cost_usd,
              error,
            };
          }
        }
      }
      if (!sawResult) {
        yield {
          type: 'result',
          ok: false,
          durationMs: Date.now() - started,
          error: 'agent stream ended without a result',
        };
      }
    } catch (err) {
      const aborted = opts.abort.aborted || abortController.signal.aborted;
      yield {
        type: 'result',
        ok: false,
        durationMs: Date.now() - started,
        error: aborted ? 'interrupted' : (err as Error).message,
      };
    } finally {
      releaseCapture(); // no-op if already released; frees the mutex on any exit
      opts.abort.removeEventListener('abort', onAbort);
    }
  }
}
