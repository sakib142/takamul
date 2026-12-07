import { loadConfig, ConfigError } from '../config/loader.js';
import { Daemon } from '../daemon.js';
import { log } from '../log.js';

export async function cmdStart(opts: { config?: string }): Promise<void> {
  let loaded;
  try {
    loaded = loadConfig(opts.config);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
  for (const w of loaded.warnings) log.warn(w);

  const daemon = new Daemon(loaded.config);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'received shutdown signal');
    await daemon.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await daemon.start();
  } catch (err) {
    console.error(`failed to start: ${(err as Error).message}`);
    process.exit(1);
  }
}
