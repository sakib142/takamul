import { describe, expect, it } from 'vitest';
import { routeAgent } from '../src/core/agents.js';

const NAMES = ['claude', 'reviewer'];

describe('routeAgent', () => {
  it('routes "name: text" prefixes and strips them', () => {
    expect(routeAgent('reviewer: check this', NAMES)).toEqual({
      agent: 'reviewer',
      text: 'check this',
    });
  });

  it('routes "@name text" and "@name: text"', () => {
    expect(routeAgent('@reviewer check this', NAMES).agent).toBe('reviewer');
    expect(routeAgent('@reviewer: check this', NAMES)).toEqual({
      agent: 'reviewer',
      text: 'check this',
    });
  });

  it('is case-insensitive', () => {
    expect(routeAgent('Reviewer: go', NAMES).agent).toBe('reviewer');
  });

  it('falls back to the first agent when unprefixed', () => {
    expect(routeAgent('just do it', NAMES)).toEqual({ agent: 'claude', text: 'just do it' });
  });

  it('leaves unknown prefixes in the text', () => {
    const r = routeAgent('note: remember this', NAMES);
    expect(r.agent).toBe('claude');
    expect(r.text).toBe('note: remember this');
  });

  it('prefers an explicit choice over the text prefix', () => {
    expect(routeAgent('reviewer: hi', NAMES, 'claude').agent).toBe('claude');
  });

  it('ignores an explicit choice that is not configured', () => {
    expect(routeAgent('hi', NAMES, 'ghost').agent).toBe('claude');
  });
});
