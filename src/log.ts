import { pino } from 'pino';

/** Token-shaped strings that must never reach the logs. */
const SECRET_PATTERNS = [
  /xoxb-[A-Za-z0-9-]+/g, // Slack bot tokens
  /xapp-[A-Za-z0-9-]+/g, // Slack app-level tokens
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g, // Telegram bot tokens
  /sk-ant-[A-Za-z0-9-_]+/g, // Anthropic API keys
];

export function redact(text: string): string {
  let out = text;
  for (const p of SECRET_PATTERNS) out = out.replace(p, '[redacted]');
  return out;
}

export const log = pino({
  level: process.env.CODEMUX_LOG_LEVEL ?? 'info',
  transport: process.stdout.isTTY
    ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } }
    : undefined,
  hooks: {
    logMethod(args, method) {
      const cleaned = args.map((a) => (typeof a === 'string' ? redact(a) : a)) as typeof args;
      method.apply(this, cleaned);
    },
  },
});
