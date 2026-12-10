import { GrammyError } from 'grammy';

/**
 * Supervised-reconnect helpers shared by polling/streaming connectors. The key
 * decision (mirroring botmux's transports) is classifying a transport failure as
 * retryable — back off and re-acquire — vs terminal, where retrying is pointless
 * (a revoked token) and the connector should surface `failed` instead of looping.
 */

export type FailureClass = 'retryable' | 'terminal';

/**
 * Classify a Telegram/grammy polling failure.
 * - 401 (unauthorized — revoked/invalid token) is terminal.
 * - 409 ("terminated by other getUpdates") is retryable: another consumer grabbed
 *   the update stream; back off and re-acquire once it releases.
 * - Everything else (network drops, 5xx, timeouts) is retryable.
 */
export function classifyPollError(err: unknown): FailureClass {
  if (err instanceof GrammyError) {
    if (err.error_code === 401) return 'terminal';
    return 'retryable';
  }
  return 'retryable';
}

/**
 * Full-jitter capped exponential backoff. `attempt` is 1-based.
 * delay = random in [0, min(cap, base * 2^(attempt-1))].
 * `rand` is injectable for deterministic tests.
 */
export function backoffDelay(
  attempt: number,
  base = 1000,
  cap = 60_000,
  rand: () => number = Math.random,
): number {
  const exp = Math.min(cap, base * 2 ** Math.min(30, Math.max(0, attempt - 1)));
  return Math.floor(rand() * exp);
}

/** Short, log-safe description of a transport error. */
export function describeError(err: unknown): string {
  if (err instanceof GrammyError) {
    return `${err.error_code} ${err.description}`;
  }
  return err instanceof Error ? err.message : String(err);
}
