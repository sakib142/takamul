import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { defaultConfigPath } from '../config/loader.js';

const SLACK_HELP = `
Slack setup:
  1. Go to https://api.slack.com/apps -> "Create New App" -> "From a manifest"
     and paste examples/slack-app-manifest.json from the takamul repo
     (Socket Mode on, events: app_mention + message, scopes: app_mentions:read,
     chat:write, channels:history, im:history).
  2. "Install to Workspace", then copy:
     - Bot token (xoxb-...)  from OAuth & Permissions
     - App-level token (xapp-...) with connections:write from Basic Information
  3. Your Slack member ID is under your profile -> "..." -> Copy member ID.
`;

const TELEGRAM_HELP = `
Telegram setup:
  1. Message @BotFather -> /newbot -> copy the bot token.
  2. To use the bot in groups, also send /setprivacy -> Disable.
  3. Get your numeric user id by messaging @userinfobot.
`;

export async function cmdInit(opts: { config?: string }): Promise<void> {
  const path = opts.config ?? defaultConfigPath();
  if (existsSync(path)) {
    console.error(`config already exists at ${path} — edit it directly or remove it first.`);
    process.exit(1);
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (q: string): Promise<string> => (await rl.question(q)).trim();

  console.log('takamul init — minimal interactive setup\n');

  const config: Record<string, unknown> = {};

  const workdir = await ask('Allowed working-directory root (e.g. ~/projects): ');
  const agent = {
    permissionMode: 'acceptEdits',
    maxConcurrentSessions: 3,
    idleTimeoutMinutes: 60,
    allowedWorkdirs: [workdir || '~/projects'],
  };
  config.agent = agent;

  if ((await ask('Configure Slack? [y/N]: ')).toLowerCase() === 'y') {
    console.log(SLACK_HELP);
    const botToken = await ask('Slack bot token (xoxb-... or ${SLACK_BOT_TOKEN}): ');
    const appToken = await ask('Slack app token (xapp-... or ${SLACK_APP_TOKEN}): ');
    const userId = await ask('Your Slack member ID (U...): ');
    const channel = await ask('A Slack channel ID to map (C..., empty to skip): ');
    const cwd = channel ? await ask(`Working directory for ${channel}: `) : '';
    config.slack = {
      botToken,
      appToken,
      allowedUserIds: userId ? [userId] : [],
      channels: channel ? { [channel]: { cwd } } : {},
    };
  }

  if ((await ask('Configure Telegram? [y/N]: ')).toLowerCase() === 'y') {
    console.log(TELEGRAM_HELP);
    const botToken = await ask('Telegram bot token (or ${TELEGRAM_BOT_TOKEN}): ');
    const userId = await ask('Your numeric Telegram user id: ');
    const chat = await ask('A chat id to map (empty to map all chats to one dir): ');
    const cwd = await ask(`Working directory for ${chat || 'all chats ("*")'}: `);
    config.telegram = {
      botToken,
      allowedUserIds: userId ? [Number(userId)] : [],
      // The first configured user is also an admin, so they can /grant others
      // and run `takamul telegram pair` without editing the config again.
      adminUserIds: userId ? [Number(userId)] : [],
      chats: { [chat || '*']: { cwd } },
    };
  }

  rl.close();

  if (!config.slack && !config.telegram) {
    console.error('\nnothing configured — at least one platform is required.');
    process.exit(1);
  }

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  console.log(`\nWrote ${path} (mode 600).`);
  console.log('Review it, then run: takamul start');
}
