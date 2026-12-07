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
  header select { display: none; padding: 4px 8px; font-size: 12px; max-width: 220px; }
  form { position: relative; }
  #mention {
    position: absolute; bottom: calc(100% + 6px); left: 110px;
    background: #181b24; border: 1px solid #313648; border-radius: 8px;
    min-width: 180px; display: none; overflow: hidden;
    box-shadow: 0 6px 20px rgba(0,0,0,0.45); z-index: 10;
  }
  #mention .item { padding: 7px 14px; cursor: pointer; font-size: 14px; }
  #mention .item.sel { background: #2b3350; }
  #mention .hint { padding: 4px 14px 6px; color: #8b90a0; font-size: 11px; }
</style>
</head>
<body>
<header>
  <h1>codemux</h1>
  <span class="thread" id="threadLabel"></span>
  <select id="project" title="Project folder for this session" style="display:none"></select>
  <button id="newSession" type="button">New session</button>
</header>
<div id="log"></div>
<form id="form">
  <div id="mention"></div>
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

  // Project picker: choose which repo this session works in. The choice is
  // remembered per thread; the server fixes a thread's directory on its
  // first message, so switching mid-thread needs /cd or a new session.
  const projectSelect = document.getElementById('project');
  fetch('/api/projects')
    .then(r => r.json())
    .then(({ projects, default: def }) => {
      if (!Array.isArray(projects) || projects.length === 0) return;
      if (projects.length === 1 && def) return; // nothing to choose
      for (const p of projects) {
        const o = document.createElement('option');
        o.value = p.name; o.textContent = '▦ ' + p.name; o.title = p.path;
        if (def && p.path === def) o.selected = true;
        projectSelect.appendChild(o);
      }
      const saved = sessionStorage.getItem('codemux-project-' + thread);
      if (saved) projectSelect.value = saved;
      projectSelect.style.display = 'block';
      projectSelect.addEventListener('change', () => {
        sessionStorage.setItem('codemux-project-' + thread, projectSelect.value);
      });
    });

  const agentSelect = document.getElementById('agent');
  let agentNames = [];
  fetch('/api/agents')
    .then(r => r.json())
    .then(names => {
      if (!Array.isArray(names)) return;
      agentNames = names;
      if (names.length < 2) return;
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
        project: projectSelect.style.display !== 'none' ? projectSelect.value : undefined,
      }),
    });
  });
  // @-mention autocomplete: typing "@" plus letters suggests agent names.
  const mentionBox = document.getElementById('mention');
  const mention = { open: false, items: [], index: 0, start: -1 };

  function closeMention() {
    mention.open = false;
    mentionBox.style.display = 'none';
  }
  function renderMention() {
    mentionBox.innerHTML = '';
    mention.items.forEach((name, i) => {
      const el = document.createElement('div');
      el.className = 'item' + (i === mention.index ? ' sel' : '');
      el.textContent = '@' + name;
      el.addEventListener('mousedown', (e) => { e.preventDefault(); acceptMention(i); });
      mentionBox.appendChild(el);
    });
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = 'Tab or Enter to complete';
    mentionBox.appendChild(hint);
    mentionBox.style.display = 'block';
  }
  function updateMention() {
    const pos = input.selectionStart;
    const before = input.value.slice(0, pos);
    const m = /(^|\\s)@([a-zA-Z0-9_-]*)$/.exec(before);
    if (!m || agentNames.length === 0) { closeMention(); return; }
    const q = m[2].toLowerCase();
    const items = agentNames.filter(n => n.toLowerCase().startsWith(q));
    if (items.length === 0) { closeMention(); return; }
    mention.open = true;
    mention.items = items;
    mention.index = Math.min(mention.index, items.length - 1);
    mention.start = pos - m[2].length;
    renderMention();
  }
  function acceptMention(i) {
    const name = mention.items[i !== undefined ? i : mention.index];
    if (!name) return;
    const pos = input.selectionStart;
    input.value = input.value.slice(0, mention.start) + name + ' ' + input.value.slice(pos);
    const caret = mention.start + name.length + 1;
    input.setSelectionRange(caret, caret);
    closeMention();
    input.focus();
  }

  input.addEventListener('input', updateMention);
  input.addEventListener('blur', () => setTimeout(closeMention, 150));
  input.addEventListener('keydown', (e) => {
    if (mention.open) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        mention.index = (mention.index + 1) % mention.items.length;
        renderMention();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        mention.index = (mention.index - 1 + mention.items.length) % mention.items.length;
        renderMention();
        return;
      }
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault();
        acceptMention();
        return;
      }
      if (e.key === 'Escape') {
        closeMention();
        return;
      }
    }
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
