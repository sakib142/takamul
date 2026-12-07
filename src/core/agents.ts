/** Routing of messages to named agents ("teammates"). */

export interface RoutedMessage {
  /** The chosen agent name, always one of the configured names. */
  agent: string;
  /** Message text with any agent prefix stripped. */
  text: string;
}

/**
 * Pick the target agent for a message. An explicit choice (web UI picker)
 * wins; otherwise a leading "name:", "@name" or "@name:" prefix routes to
 * that agent; anything else goes to the default (first configured) agent.
 */
export function routeAgent(
  text: string,
  agentNames: string[],
  explicit?: string,
): RoutedMessage {
  const fallback = agentNames[0] ?? 'claude';
  const lower = (s: string) => s.toLowerCase();

  if (explicit && agentNames.some((n) => lower(n) === lower(explicit))) {
    return { agent: agentNames.find((n) => lower(n) === lower(explicit))!, text };
  }

  const m = /^@?([a-z0-9_-]+)\s*[:,]\s+(.*)$/is.exec(text) ?? /^@([a-z0-9_-]+)\s+(.*)$/is.exec(text);
  if (m) {
    const name = agentNames.find((n) => lower(n) === lower(m[1]!));
    if (name) return { agent: name, text: m[2]!.trim() };
  }

  return { agent: fallback, text };
}
