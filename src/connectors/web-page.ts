/** The single-page chat UI served by the web connector. Self-contained: no external assets. */
export const PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>codemux</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: #11131a; color: #e6e6ea;
    font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    display: flex; flex-direction: column; height: 100vh;
  }
  header {
    padding: 10px 16px; background: #181b24; border-bottom: 1px solid #262a36;
    display: flex; align-items: center; gap: 12px;
  }
  header h1 { font-size: 15px; margin: 0; font-weight: 600; }
  header .thread { color: #8b90a0; font-size: 12px; flex: 1; }
  header button {
    background: #262a36; color: #e6e6ea; border: 0; border-radius: 6px;
    padding: 5px 10px; font-size: 12px; cursor: pointer;
  }
  header button:hover { background: #313648; }
  #log { flex: 1; overflow-y: auto; padding: 16px; }
  .msg { max-width: 820px; margin: 0 auto 12px; padding: 10px 14px; border-radius: 10px; }
  .msg.user { background: #2b3350; margin-left: auto; margin-right: 0; max-width: 60%; }
  .msg.bot { background: #1b1e29; border: 1px solid #262a36; }
  .msg pre {
    background: #10121a; border: 1px solid #262a36; border-radius: 8px;
    padding: 10px; overflow-x: auto; font-size: 13px;
  }
  .msg code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
  .msg a { color: #7aa2ff; }
  form {
    display: flex; gap: 8px; padding: 12px 16px; background: #181b24;
    border-top: 1px solid #262a36;
  }
  textarea {
    flex: 1; resize: none; background: #11131a; color: #e6e6ea;
    border: 1px solid #262a36; border-radius: 8px; padding: 10px 12px;
    font: inherit; height: 44px;
  }
  textarea:focus { outline: 1px solid #3d4566; }
  form button {
    background: #4256c5; color: #fff; border: 0; border-radius: 8px;
    padding: 0 18px; font-size: 14px; cursor: pointer;
  }
  form button:hover { background: #4e63da; }
  select {
    background: #11131a; color: #e6e6ea; border: 1px solid #262a36;
    border-radius: 8px; padding: 0 10px; font: inherit; display: none;
  }
</style>
</head>
<body>
<header>
  <h1>codemux</h1>
  <span class="thread" id="threadLabel"></span>
  <button id="newSession" type="button">New session</button>
</header>
<div id="log"></div>
<form id="form">
  <select id="agent" title="Which agent to address"></select>
  <textarea id="input" placeholder="Message the agent… (Enter to send, Shift+Enter for newline)"></textarea>
  <button type="submit">Send</button>
</form>
<script>
  let thread = sessionStorage.getItem('codemux-thread')
    || ('t' + Date.now().toString(36));
  sessionStorage.setItem('codemux-thread', thread);

  const log = document.getElementById('log');
  const label = document.getElementById('threadLabel');
  label.textContent = 'session ' + thread;

  function msgEl(id) {
    let el = document.getElementById('m' + id);
    if (!el) {
      el = document.createElement('div');
      el.id = 'm' + id;
      log.appendChild(el);
    }
    return el;
  }
  function render(entry) {
    const el = msgEl(entry.id);
    el.className = 'msg ' + entry.role;
    el.innerHTML = entry.html;
    log.scrollTop = log.scrollHeight;
  }

  fetch('/api/history?thread=' + thread)
    .then(r => r.json())
    .then(entries => entries.forEach(render));

  const agentSelect = document.getElementById('agent');
  fetch('/api/agents')
    .then(r => r.json())
    .then(names => {
      if (!Array.isArray(names) || names.length < 2) return;
      for (const n of names) {
        const o = document.createElement('option');
        o.value = n; o.textContent = n;
        agentSelect.appendChild(o);
      }
      agentSelect.style.display = 'block';
    });

  const roles = {};
  const es = new EventSource('/api/events');
  es.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    if (ev.thread !== thread) return;
    if (ev.op === 'post') { roles[ev.id] = ev.role; render(ev); }
    if (ev.op === 'edit') render({ id: ev.id, role: roles[ev.id] || 'bot', html: ev.html });
  };

  const form = document.getElementById('form');
  const input = document.getElementById('input');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    fetch('/api/message', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        thread, text,
        agent: agentSelect.style.display !== 'none' ? agentSelect.value : undefined,
      }),
    });
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  document.getElementById('newSession').addEventListener('click', () => {
    sessionStorage.setItem('codemux-thread', 't' + Date.now().toString(36));
    location.reload();
  });
</script>
</body>
</html>`;
