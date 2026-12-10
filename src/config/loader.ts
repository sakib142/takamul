import { readFileSync, statSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { configSchema, type Config } from './schema.js';

export class ConfigError extends Error {}

export function defaultConfigPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME;
  const base = xdg && xdg.trim() !== '' ? xdg : join(homedir(), '.config');
  return join(base, 'takamul', 'config.json');
}

export function expandHome(p: string): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}

/** Replace ${ENV_VAR} references with their values; throw on missing vars. */
export function resolveEnvRefs(value: unknown, missing: string[]): unknown {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Z0-9_]+)\}/gi, (_, name: string) => {
      const v = process.env[name];
      if (v === undefined) {
        missing.push(name);
        return '';
      }
      return v;
    });
  }
  if (Array.isArray(value)) return value.map((v) => resolveEnvRefs(v, missing));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        resolveEnvRefs(v, missing),
      ]),
    );
  }
  return value;
}

export interface LoadedConfig {
  config: Config;
  path: string;
  warnings: string[];
}

/** Resolve a mapped cwd and verify it exists inside an allowed workdir root. */
export function resolveWorkdir(
  cwd: string,
  allowedRoots: string[],
): { ok: true; path: string } | { ok: false; reason: string } {
  const expanded = resolve(expandHome(cwd));
  if (!existsSync(expanded)) {
    return { ok: false, reason: `working directory does not exist: ${expanded}` };
  }
  const inside = allowedRoots.some((root) => {
    const r = resolve(expandHome(root));
    return expanded === r || expanded.startsWith(r + sep);
  });
  if (!inside) {
    return {
      ok: false,
      reason: `working directory ${expanded} is outside agent.allowedWorkdirs`,
    };
  }
  return { ok: true, path: expanded };
}

export function loadConfig(path?: string): LoadedConfig {
  const configPath = path ? resolve(expandHome(path)) : defaultConfigPath();
  if (!isAbsolute(configPath) || !existsSync(configPath)) {
    throw new ConfigError(
      `config file not found: ${configPath}\nRun "takamul init" to create one.`,
    );
  }

  const warnings: string[] = [];
  const mode = statSync(configPath).mode & 0o777;
  if (mode & 0o077) {
    warnings.push(
      `config file ${configPath} is readable by other users (mode ${mode.toString(8)}); run: chmod 600 "${configPath}"`,
    );
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (err) {
    throw new ConfigError(
      `config file ${configPath} is not valid JSON: ${(err as Error).message}`,
    );
  }

  const missing: string[] = [];
  const resolved = resolveEnvRefs(raw, missing);
  if (missing.length > 0) {
    throw new ConfigError(
      `config references undefined environment variables: ${[...new Set(missing)].join(', ')}`,
    );
  }

  const parsed = configSchema.safeParse(resolved);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new ConfigError(`invalid config at ${configPath}:\n${issues}`);
  }
  const config = parsed.data;

  // Validate every mapped cwd upfront so misconfiguration fails at startup,
  // not on the first message.
  // A chat may omit cwd (user picks a project in-chat); only validate the ones
  // that set a default.
  const mappings: Array<[string, string]> = [];
  for (const [id, ch] of Object.entries(config.slack?.channels ?? {})) {
    if (ch.cwd) mappings.push([`slack.channels.${id}`, ch.cwd]);
  }
  for (const [id, ch] of Object.entries(config.telegram?.chats ?? {})) {
    if (ch.cwd) mappings.push([`telegram.chats.${id}`, ch.cwd]);
  }
  if (config.web?.cwd) {
    mappings.push(['web.cwd', config.web.cwd]);
  }
  for (const [label, cwd] of mappings) {
    const r = resolveWorkdir(cwd, config.agent.allowedWorkdirs);
    if (!r.ok) throw new ConfigError(`${label}: ${r.reason}`);
  }

  const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
  if (config.web && !LOOPBACK.has(config.web.host) && !config.web.token) {
    throw new ConfigError(
      `web.host "${config.web.host}" exposes the console beyond this machine — set web.token (min 8 chars) to protect it.`,
    );
  }
  if (config.web && !LOOPBACK.has(config.web.host)) {
    warnings.push(
      `web console is reachable on the network (host ${config.web.host}) — token auth is on; anyone with the token can run agents on this machine`,
    );
  }

  if ((config.slack?.allowedUserIds ?? []).length === 0 && config.slack) {
    warnings.push(
      'slack.allowedUserIds is empty — the bot will ignore every Slack message (fail closed)',
    );
  }
  if ((config.telegram?.allowedUserIds ?? []).length === 0 && config.telegram) {
    warnings.push(
      'telegram.allowedUserIds is empty — the bot will ignore every Telegram message (fail closed)',
    );
  }

  return { config, path: configPath, warnings };
}
