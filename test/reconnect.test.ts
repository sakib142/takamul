import { describe, expect, it } from 'vitest';
import { GrammyError } from 'grammy';
import { backoffDelay, classifyPollError, describeError } from '../src/connectors/reconnect.js';

/** Build a GrammyError-shaped object without a live API call. */
function grammyErr(code: number, description: string): GrammyError {
  return new GrammyError(
    `Call to 'getUpdates' failed!`,
    { ok: false, error_code: code, description },
    'getUpdates',
    {},
  );
}

describe('classifyPollError', () => {
  it('treats a 409 (another getUpdates consumer) as retryable', () => {
    const err = grammyErr(409, 'Conflict: terminated by other getUpdates request');
    expect(classifyPollError(err)).toBe('retryable');
  });

  it('treats a 401 (revoked/invalid token) as terminal', () => {
    expect(classifyPollError(grammyErr(401, 'Unauthorized'))).toBe('terminal');
  });

  it('treats network / unknown errors as retryable', () => {
    expect(classifyPollError(new Error('ECONNRESET'))).toBe('retryable');
    expect(classifyPollError(grammyErr(500, 'Internal Server Error'))).toBe('retryable');
  });
});

describe('backoffDelay', () => {
  it('grows exponentially and is capped', () => {
    const max = (attempt: number, cap = 60_000) => backoffDelay(attempt, 1000, cap, () => 1);
    expect(max(1)).toBe(1000); // 1000 * 2^0
    expect(max(2)).toBe(2000);
    expect(max(3)).toBe(4000);
    expect(max(100)).toBe(60_000); // capped
  });

  it('applies full jitter within [0, ceiling]', () => {
    expect(backoffDelay(3, 1000, 60_000, () => 0)).toBe(0);
    expect(backoffDelay(3, 1000, 60_000, () => 0.5)).toBe(2000); // 0.5 * 4000
  });
});

describe('describeError', () => {
  it('summarizes a GrammyError with code and description', () => {
    expect(describeError(grammyErr(409, 'Conflict: terminated'))).toBe('409 Conflict: terminated');
  });
  it('falls back to the message for plain errors', () => {
    expect(describeError(new Error('boom'))).toBe('boom');
  });
});
