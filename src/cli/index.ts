// The shebang is added by the tsup banner at build time.
import { Command } from 'commander';
import { cmdInit } from './cmd-init.js';
import { cmdRun } from './cmd-run.js';
import { cmdSend } from './cmd-send.js';
import { cmdChat } from './cmd-chat.js';
import { cmdStart } from './cmd-start.js';
import { cmdStatus } from './cmd-status.js';

const program = new Command();

program
  .name('takamul')
  .description(
    'Local daemon bridging Slack and Telegram threads to live-streaming Claude Code sessions',
  )
  .version('0.1.0');

program
  .command('init')
  .description('create a config file interactively')
  .option('-c, --config <path>', 'config file path')
  .action(cmdInit);

program
  .command('start')
  .description('start the daemon (foreground)')
  .option('-c, --config <path>', 'config file path')
  .action(cmdStart);

program
  .command('status')
  .description('show daemon status and active sessions')
  .action(cmdStatus);

program
  .command('send')
  .description('from inside an agent session: post a note or hand work to another agent')
  .argument('<text>', 'message; start with "@<agent> " to trigger that agent')
  .action(cmdSend);

program
  .command('chat')
  .description('follow and drive a session from the terminal (same session as the web console)')
  .argument('[thread]', 'thread id to attach to (otherwise pick from a list)')
  .option('-c, --config <path>', 'config file path')
  .option('-u, --url <base>', 'daemon base URL (default http://127.0.0.1:<port>)')
  .option('-t, --token <token>', 'access token for LAN-exposed daemons')
  .action(cmdChat);

program
  .command('trigger')
  .description('fire a configured schedule immediately')
  .argument('<name>', 'schedule name from the config')
  .action(async (name: string) => {
    const { ipcRequest } = await import('../status/ipc.js');
    const res = await ipcRequest<{ ok: boolean; error?: string }>({ op: 'trigger', name });
    if (!res.ok) {
      console.error(res.error ?? 'trigger failed');
      process.exit(1);
    }
    console.log(`schedule "${name}" fired`);
  });

const telegram = program.command('telegram').description('Telegram connector management');
telegram
  .command('pair')
  .description('arm a one-time pairing code; DM it to the bot to become an admin')
  .action(async () => {
    const { ipcRequest } = await import('../status/ipc.js');
    const res = await ipcRequest<{ ok: boolean; code?: string; error?: string }>({ op: 'pair' });
    if (!res.ok || !res.code) {
      console.error(res.error ?? 'pairing failed (is the daemon running with telegram configured?)');
      process.exit(1);
    }
    console.log('Send this to your bot in a direct message within 2 minutes:\n');
    console.log('  ' + res.code + '\n');
    console.log('The first direct message matching this code claims admin.');
  });

program
  .command('run', { hidden: true })
  .description('debug: run one agent turn without a chat platform')
  .argument('<prompt>', 'prompt to send')
  .option('-C, --cwd <dir>', 'working directory')
  .option('-r, --resume <sessionId>', 'resume a session')
  .option('-p, --permission-mode <mode>', 'permission mode')
  .action(cmdRun);

program.parseAsync().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
