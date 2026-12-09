import { get as httpGet } from 'node:http';
import { createInterface } from 'node:readline';
import { loadConfig } from '../config/loader.js';
import { stripHtml } from '../connectors/web-threads.js';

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

function withToken(base: string, path: string, token?: string): string {
  const sep = path.includes('?') ? '&' : '?';
  return base + path + (token ? `${sep}token=${encodeURIComponent(token)}` : '');
}

/** Minimal SSE subscriber (Node's http; no external deps). */
function subscribe(url: string, onEvent: (ev: Record<string, unknown>) => void): () => void {
  const req = httpGet(url, (res) => {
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
  });
  req.on('error', () => undefined);
  return () => req.destroy();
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

  const hist = await getJson<Entry[] | { entries: Entry[]; name?: string | null }>(
    `/api/history?thread=${encodeURIComponent(thread)}`,
  );
  const history = Array.isArray(hist) ? hist : hist.entries;
  const label = !Array.isArray(hist) && hist.name ? hist.name : thread;
  console.log(`— attached to #${label} (${history.length} messages) — /quit to leave —`);
  for (const e of history) console.log(entryToText(e));

  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
  const printed = new Set<number>();
  for (const e of history) printed.add(e.id);
  let workingShown = false;

  const show = (text: string) => {
    process.stdout.write('\r\x1b[K'); // clear the prompt line
    console.log(text);
    rl.prompt(true);
  };

  const stop = subscribe(api('/api/events'), (ev) => {
    if (ev.thread !== thread) return;
    const e = { id: ev.id as number, role: ev.role as string, html: ev.html as string };
    if (ev.op === 'post' && e.role === 'user' && !printed.has(e.id)) {
      printed.add(e.id);
      show(entryToText(e));
      return;
    }
    if (e.role !== 'user' && !printed.has(e.id)) {
      if (isFinal(e)) {
        printed.add(e.id);
        workingShown = false;
        show(entryToText(e));
      } else if (!workingShown) {
        workingShown = true;
        show('⋯ working');
      }
    }
  });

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
        body: JSON.stringify({ thread, text }),
      }).catch((err: Error) => show(`✗ send failed: ${err.message}`));
    }
    rl.prompt();
  });
  rl.on('close', () => {
    stop();
    process.exit(0);
  });
}
