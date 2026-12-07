import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, resolveEnvRefs, resolveWorkdir } from '../src/config/loader.js';

function writeConfig(obj: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'codemux-cfg-'));
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify(obj), { mode: 0o600 });
  return path;
}

function validConfig(workdir: string) {
  return {
    agent: { allowedWorkdirs: [workdir] },
    telegram: {
      botToken: 'tok',
      allowedUserIds: [1],
      chats: { '*': { cwd: workdir } },
    },
  };
}

const savedEnv = { ...process.env };
afterEach(() => {
  process.env = { ...savedEnv };
});

describe('resolveEnvRefs', () => {
  it('substitutes ${VAR} references', () => {
    process.env.CODEMUX_TEST_TOKEN = 'secret';
    const missing: string[] = [];
    const out = resolveEnvRefs({ a: '${CODEMUX_TEST_TOKEN}' }, missing) as { a: string };
    expect(out.a).toBe('secret');
    expect(missing).toHaveLength(0);
  });

  it('collects missing variables', () => {
    const missing: string[] = [];
    resolveEnvRefs({ a: '${CODEMUX_DOES_NOT_EXIST}' }, missing);
    expect(missing).toContain('CODEMUX_DOES_NOT_EXIST');
  });
});

describe('resolveWorkdir', () => {
  it('rejects directories outside the allowlist', () => {
    const root = mkdtempSync(join(tmpdir(), 'codemux-root-'));
    const outside = mkdtempSync(join(tmpdir(), 'codemux-outside-'));
    expect(resolveWorkdir(outside, [root]).ok).toBe(false);
    expect(resolveWorkdir(root, [root]).ok).toBe(true);
  });

  it('rejects missing directories', () => {
    const root = mkdtempSync(join(tmpdir(), 'codemux-root-'));
    expect(resolveWorkdir(join(root, 'missing'), [root]).ok).toBe(false);
  });
});

describe('loadConfig', () => {
  it('loads a valid config and applies defaults', () => {
    const workdir = mkdtempSync(join(tmpdir(), 'codemux-wd-'));
    const { config } = loadConfig(writeConfig(validConfig(workdir)));
    expect(config.agent.permissionMode).toBe('acceptEdits');
    expect(config.agent.maxConcurrentSessions).toBe(3);
  });

  it('fails on a config with no platform', () => {
    const workdir = mkdtempSync(join(tmpdir(), 'codemux-wd-'));
    const path = writeConfig({ agent: { allowedWorkdirs: [workdir] } });
    expect(() => loadConfig(path)).toThrow(ConfigError);
  });

  it('fails when a mapped cwd is outside allowedWorkdirs', () => {
    const workdir = mkdtempSync(join(tmpdir(), 'codemux-wd-'));
    const outside = mkdtempSync(join(tmpdir(), 'codemux-out-'));
    const cfg = validConfig(workdir);
    cfg.telegram.chats['*'] = { cwd: outside };
    expect(() => loadConfig(writeConfig(cfg))).toThrow(/outside agent.allowedWorkdirs/);
  });

  it('fails on bypassPermissions without dangerouslyAllowAll', () => {
    const workdir = mkdtempSync(join(tmpdir(), 'codemux-wd-'));
    const cfg = validConfig(workdir) as Record<string, any>;
    cfg.agent.permissionMode = 'bypassPermissions';
    expect(() => loadConfig(writeConfig(cfg))).toThrow(/dangerouslyAllowAll/);
  });

  it('warns on an empty allowlist instead of failing', () => {
    const workdir = mkdtempSync(join(tmpdir(), 'codemux-wd-'));
    const cfg = validConfig(workdir);
    cfg.telegram.allowedUserIds = [];
    const { warnings } = loadConfig(writeConfig(cfg));
    expect(warnings.some((w) => w.includes('fail closed'))).toBe(true);
  });

  it('fails on a missing file with a pointer to init', () => {
    expect(() => loadConfig('/nonexistent/config.json')).toThrow(/codemux init/);
  });
});
