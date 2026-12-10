import type { AccessStore } from './access-store.js';
import type { IncomingMessage } from './types.js';

/**
 * Pre-routing management commands for Telegram, decided before the ACL gate so
 * a not-yet-allowed user can still complete pairing. Mirrors botmux's DingTalk
 * management layer (/grant, /revoke) plus challenge-code pairing. Admin commands
 * are owned here, never passed to the session manager.
 *
 * `decideTelegramManagement` applies the store effect (claim/grant/revoke) and
 * returns the reply to send; a `none` result means fall through to the ACL and
 * normal handling. The store persists itself — the daemon only sends the reply.
 */

export type ManagementAction =
  | { kind: 'none' } // fall through to ACL + normal handling
  | { kind: 'paired'; userId: string; reply: string }
  | { kind: 'grant'; target: string; reply: string }
  | { kind: 'revoke'; target: string; reply: string }
  | { kind: 'denied'; reply: string }; // consumed with a reply, no state change

const GRANT_RE = /^\/grant\s+(-?\d+)\s*$/i;
const REVOKE_RE = /^\/revoke\s+(-?\d+)\s*$/i;

/** Only DMs may pair or run admin commands; a group message cannot claim identity. */
export function decideTelegramManagement(
  msg: IncomingMessage,
  store: AccessStore,
  now: number = Date.now(),
): ManagementAction {
  const text = msg.text.trim();
  const isDm = msg.kind === 'dm';

  // Pairing: a DM whose text is exactly the armed code claims admin.
  if (isDm && store.pairingPending(now) && store.tryClaim(msg.userId, text, now)) {
    return {
      kind: 'paired',
      userId: msg.userId,
      reply: '✅ Paired — you are now an admin. Use /grant <id> and /revoke <id> to manage access.',
    };
  }

  const grant = GRANT_RE.exec(text);
  const revoke = REVOKE_RE.exec(text);
  if (!grant && !revoke) return { kind: 'none' };

  // /grant and /revoke are admin-only.
  if (!store.isAdmin(msg.userId)) {
    return { kind: 'denied', reply: '⛔ Admins only.' };
  }
  if (grant) {
    const target = grant[1]!;
    const res = store.grant(target);
    return {
      kind: 'grant',
      target,
      reply: res.error ? `ℹ️ ${target}: ${res.error}` : `✅ Granted access to ${target}.`,
    };
  }
  const target = revoke![1]!;
  const res = store.revoke(target);
  return {
    kind: 'revoke',
    target,
    reply: res.ok ? `✅ Revoked access for ${target}.` : `⛔ ${res.error}.`,
  };
}
