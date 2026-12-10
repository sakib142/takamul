import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Runtime access control for chat platforms, persisted so pairings and grants
 * survive a restart. Mirrors botmux's DingTalk model: a config allowlist is the
 * static seed, and admins can grant/revoke additional users at runtime; an admin
 * is claimed once by DMing a one-time challenge code back to the bot.
 *
 * Two durable sets — `admins` and `granted` — plus an in-memory pairing
 * challenge. User ids are platform ids as strings (Telegram numeric id → string).
 */

interface Persisted {
  admins: string[];
  granted: string[];
}

export interface MutationResult {
  ok: boolean;
  /** Human-readable reason shown to the actor on failure. */
  error?: string;
}

export function defaultAccessPath(): string {
  const xdg = process.env.XDG_STATE_HOME;
  const base = xdg && xdg.trim() !== '' ? xdg : join(homedir(), '.local', 'state');
  return join(base, 'takamul', 'telegram-access.json');
}

/** A pairing code lives this long before it must be re-armed. */
export const PAIRING_TTL_MS = 120_000;

export class AccessStore {
  private admins = new Set<string>();
  private granted = new Set<string>();
  private challenge: { code: string; expiresAt: number } | null = null;

  constructor(private readonly path: string = defaultAccessPath()) {
    if (existsSync(this.path)) {
      try {
        const raw = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<Persisted>;
        for (const a of raw.admins ?? []) this.admins.add(String(a));
        for (const g of raw.granted ?? []) this.granted.add(String(g));
      } catch {
        // A corrupt store is not fatal; access just falls back to config.
      }
    }
  }

  isAdmin(userId: string): boolean {
    return this.admins.has(userId);
  }

  /** Allowed by runtime state alone (config allowlist is unioned by the ACL). */
  isAllowed(userId: string): boolean {
    return this.admins.has(userId) || this.granted.has(userId);
  }

  hasAnyAdmin(): boolean {
    return this.admins.size > 0;
  }

  /** Add an admin (also implicitly allowed). Used by config seeding and pairing. */
  addAdmin(userId: string): void {
    if (!this.admins.has(userId)) {
      this.admins.add(userId);
      this.save();
    }
  }

  grant(userId: string): MutationResult {
    if (this.admins.has(userId)) return { ok: true, error: 'already an admin' };
    if (this.granted.has(userId)) return { ok: true, error: 'already granted' };
    this.granted.add(userId);
    this.save();
    return { ok: true };
  }

  revoke(userId: string): MutationResult {
    if (this.admins.has(userId)) {
      return { ok: false, error: 'cannot revoke an admin' };
    }
    if (!this.granted.delete(userId)) {
      return { ok: false, error: 'user was not granted' };
    }
    this.save();
    return { ok: true };
  }

  /**
   * Arm a one-time pairing challenge and return the code to display. Arming
   * replaces any previous pending challenge. The code is only returned here —
   * it is never logged by this module — so a reentrant display cannot leak it.
   */
  arm(now: number = Date.now()): string {
    const code = 'TAKAMUL-ID-' + randomBytes(12).toString('hex');
    this.challenge = { code, expiresAt: now + PAIRING_TTL_MS };
    return code;
  }

  pairingPending(now: number = Date.now()): boolean {
    return this.challenge !== null && this.challenge.expiresAt > now;
  }

  /**
   * Claim admin by presenting the armed code. Exactly-one-match: the first
   * exact code wins and the challenge is consumed. Caller must enforce DM-only
   * (a group message must never be able to claim identity).
   */
  tryClaim(userId: string, text: string, now: number = Date.now()): boolean {
    const c = this.challenge;
    if (!c || c.expiresAt <= now) return false;
    if (text.trim() !== c.code) return false;
    this.challenge = null;
    this.addAdmin(userId);
    return true;
  }

  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = this.path + '.tmp';
    const data: Persisted = { admins: [...this.admins], granted: [...this.granted] };
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
