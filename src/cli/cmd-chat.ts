import { get as httpGet } from 'node:http';
import { userInfo } from 'node:os';
import { createInterface } from 'node:readline';
import { loadConfig } from '../config/loader.js';
import { stripHtml } from '../core/text.js';

/** This terminal's presence label — the OS username, so the console shows who it is. */
const TERMINAL_NAME = (() => {
  try {
    return userInfo().username || 'terminal';
  } catch {
    return 'terminal';
  }
})();

interface Entry {
  id: number;
  role: 'user' | 'bot';
  html: string;
}

/** Render one transcript entry as terminal lines. Exported for tests. */
export function entryToText(e: { role: string; html: string }): string {
  const text = stripHtml(e.html).trim();
  if (e.role === 'user') {
    return text
      .split('\n')
      .map((l) => `you> ${l}`)
      .join('\n');
  }
  // Bot entries carry their agent name as a leading bold label in the HTML.
  const m = /^<b>([A-Za-z0-9_-]+):?<\/b>/.exec(e.html);
  const who = m ? m[1] : 'agent';
  return text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => `${who}> ${l}`)
    .join('\n');
}

/** A bot entry is final once its mission footer (✓/✗) or a system note landed. */
export function isFinal(e: { role: string; html: string }): boolean {
  if (e.role === 'user') return true;
  return /(^|\n)[✓✗🛑⚠📁⏳] /u.test(stripHtml(e.html));
}

/** What the chat screen should do with one SSE frame. Exported for tests. */
export function classifyEvent(
  ev: Record<string, unknown>,
  thread: string,
  printed: ReadonlySet<number>,
):
  | { kind: 'user'; entry: Entry }
  | { kind: 'final'; entry: Entry }
  | { kind: 'partial'; entry: Entry }
  | { kind: 'meta'; name?: string; archived?: boolean }
  | { kind: 'ignore' } {
  if (ev.thread !== thread) return { kind: 'ignore' };
  if (ev.op === 'meta') {
    return {
      kind: 'meta',
      name: typeof ev.name === 'string' ? ev.name : undefined,
      archived: ev.archived === true ? true : undefined,
    };
  }
  if (ev.op !== 'post' && ev.op !== 'edit') return { kind: 'ignore' };
  const entry: Entry = {
    id: ev.id as number,
    // Edit frames predating the role field default to bot: only bot turns edit.
    role: ev.role === 'user' ? 'user' : 'bot',
    html: String(ev.html ?? ''),
  };
  if (printed.has(entry.id)) return { kind: 'ignore' };
  if (entry.role === 'user') {
    return ev.op === 'post' ? { kind: 'user', entry } : { kind: 'ignore' };
  }
  return isFinal(entry) ? { kind: 'final', entry } : { kind: 'partial', entry };
}

/** Terminal rows a text block occupies at the given width. Exported for tests. */
export function blockRows(text: string, columns: number): number {
  const width = Math.max(1, columns);
  return text
    .split('\n')
    .reduce((rows, line) => rows + Math.max(1, Math.ceil(line.length / width)), 0);
}

function withToken(base: string, path: string, token?: string): string {
  const sep = path.includes('?') ? '&' : '?';
  return base + path + (token ? `${sep}token=${encodeURIComponent(token)}` : '');
}

/**
 * SSE subscriber that survives daemon restarts: on any drop it retries every
 * second and reports state flips, so the caller can catch up from history
 * (same self-heal the browser gets from EventSource + its onopen reload).
 */
function subscribe(
  url: string,
  onEvent: (ev: Record<string, unknown>) => void,
  onState: (state: 'connected' | 'lost') => void,
): () => void {
  let stopped = false;
  let destroy: (() => void) | null = null;
  let everConnected = false;

  const connect = (): void => {
    if (stopped) return;
    let retried = false;
    const retry = (): void => {
      if (stopped || retried) return;
      retried = true;
      if (everConnected) onState('lost');
      everConnected = false;
      setTimeout(connect, 1000);
    };
    const req = httpGet(url, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        retry();
        return;
      }
      everConnected = true;
      onState('connected');
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const line = frame.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          try {
            onEvent(JSON.parse(line.slice(6)));
          } catch {
            /* ignore malformed frames */
          }
        }
      });
      res.on('end', retry);
      res.on('close', retry);
    });
    req.on('error', retry);
    destroy = () => req.destroy();
  };

  connect();
  return () => {
    stopped = true;
    destroy?.();
  };
}

export async function cmdChat(
  threadArg: string | undefined,
  opts: { config?: string; url?: string; token?: string },
): Promise<void> {
  let base = opts.url;
  let token = opts.token;
  if (!base) {
    const { config } = loadConfig(opts.config);
    if (!config.web) {
      console.error('the web connector is not configured — takamul chat needs it.');
      process.exit(1);
    }
    base = `http://127.0.0.1:${config.web.port}`;
    token = token ?? config.web.token;
  }
  const api = (p: string) => withToken(base!, p, token);
  const getJson = async <T>(p: string): Promise<T> => {
    const r = await fetch(api(p));
    if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`);
    return (await r.json()) as T;
  };

  let thread = threadArg;
  if (!thread) {
    const ov = await getJson<{ threads: Array<{ id: string; name: string; state: string }> }>(
      '/api/overview',
    );
    if (ov.threads.length === 0) {
      thread = 't' + Date.now().toString(36);
      console.log(`no sessions yet — starting a new one (${thread})`);
    } else {
      console.log('Sessions:');
      ov.threads.slice(0, 15).forEach((t, i) => {
        console.log(`  [${i + 1}] ${t.name}  (${t.state})  #${t.id}`);
      });
      console.log('  [n] new session');
      const pick = await new Promise<string>((resolve) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        rl.question('attach to: ', (a) => {
          rl.close();
          resolve(a.trim());
        });
      });
      if (pick.toLowerCase() === 'n' || pick === '') {
        thread = 't' + Date.now().toString(36);
      } else {
        const idx = Number(pick);
        thread = ov.threads[idx - 1]?.id ?? pick;
      }
    }
  }

  type HistoryShape = Entry[] | { entries: Entry[]; name?: string | null };
  const fetchHistory = () => getJson<HistoryShape>(`/api/history?thread=${encodeURIComponent(thread)}`);

  const hist = await fetchHistory();
  const history = Array.isArray(hist) ? hist : hist.entries;
  let label = !Array.isArray(hist) && hist.name ? hist.name : thread;
  console.log(`— attached to #${label} (${history.length} messages) — /quit to leave —`);
  for (const e of history) console.log(entryToText(e));

  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
  const printed = new Set<number>();
  for (const e of history) printed.add(e.id);
  const isTty = process.stdout.isTTY === true;
  let workingShown = false; // non-TTY placeholder state
  let live: { id: number; rows: number } | null = null; // TTY in-progress block

  const eraseLive = (): void => {
    // The screen ends with [live block rows] + prompt line; wipe both.
    process.stdout.write('\r\x1b[K');
    if (live) process.stdout.write(`\x1b[${live.rows}A\x1b[0J`);
    live = null;
  };

  const show = (text: string) => {
    eraseLive();
    console.log(text);
    rl.prompt(true);
  };

  const renderPartial = (entry: Entry): void => {
    if (!isTty) {
      if (!workingShown) {
        workingShown = true;
        show('⋯ working');
      }
      return;
    }
    const text = entryToText(entry);
    if (text === '') return;
    eraseLive();
    process.stdout.write(text + '\n');
    // columns can be 0/undefined on odd PTYs — treat both as the 80-col default
    live = { id: entry.id, rows: blockRows(text, process.stdout.columns || 80) };
    rl.prompt(true);
  };

  // After a reconnect the SSE stream has a gap: re-fetch history (the browser's
  // onopen does the same) and print whatever finished while we were away.
  const catchUp = async (): Promise<void> => {
    try {
      const h = await fetchHistory();
      const entries = Array.isArray(h) ? h : h.entries;
      if (!Array.isArray(h) && h.name && h.name !== label) label = h.name;
      for (const e of entries) {
        if (!printed.has(e.id) && isFinal(e)) {
          printed.add(e.id);
          show(entryToText(e));
        }
      }
      show(`— reconnected to #${label} —`);
    } catch {
      show('— reconnected (history unavailable) —');
    }
  };

  let hadDrop = false;
  // api() always yields a URL with a query string (?token= or ?), so append with &.
  const eventsUrl =
    api('/api/events') +
    (api('/api/events').includes('?') ? '&' : '?') +
    `surface=terminal&name=${encodeURIComponent(TERMINAL_NAME)}`;
  const stop = subscribe(
    eventsUrl,
    (ev) => {
      const action = classifyEvent(ev, thread!, printed);
      switch (action.kind) {
        case 'user':
          printed.add(action.entry.id);
          show(entryToText(action.entry));
          return;
        case 'final':
          printed.add(action.entry.id);
          workingShown = false;
          show(entryToText(action.entry));
          return;
        case 'partial':
          renderPartial(action.entry);
          return;
        case 'meta':
          if (action.name && action.name !== label) {
            label = action.name;
            show(`— renamed to #${label} —`);
          }
          if (action.archived) {
            show('— thread closed from another surface (a new message reopens it) —');
          }
          return;
        case 'ignore':
          return;
      }
    },
    (state) => {
      if (state === 'lost') {
        hadDrop = true;
        show('— connection lost, retrying… —');
      } else if (hadDrop) {
        hadDrop = false;
        void catchUp();
      }
    },
  );

  rl.prompt();
  rl.on('line', (line) => {
    const text = line.trim();
    if (text === '/quit' || text === '/exit') {
      stop();
      rl.close();
      process.exit(0);
    }
    if (text !== '') {
      fetch(api('/api/message'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ thread, text, name: TERMINAL_NAME }),
      }).catch((err: Error) => show(`✗ send failed: ${err.message}`));
    }
    rl.prompt();
  });
  rl.on('close', () => {
    stop();
    process.exit(0);
  });
}
