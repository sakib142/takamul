/** The single-page chat UI served by the web connector. Self-contained except Google Fonts. */
export const PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>codemux</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600;700&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500;700&family=Rajdhani:wght@600;700&family=Manrope:wght@400;500;600&family=Fira+Code:wght@400;500&family=Oxanium:wght@600;700&family=Red+Hat+Text:wght@400;500;600&family=Red+Hat+Mono:wght@400;500&display=swap">
<style>
  :root {
    --ground: #0A1628; --ground-deep: #060E1B;
    --panel: #122036; --panel-2: #18293F; --panel-3: #1F3350;
    --bezel: #28405C; --bezel-lit: #3A5A80;
    --text: #E8EEF7; --muted: #7E92AC; --faint: #51647E;
    --accent: #FFB454; --accent-dim: #FFB45426;
    --ok: #7FE8C3; --alert: #FF6B35; --alert-line: #FF6B3555;
    --on-accent: var(--ground-deep);
    --display: "Chakra Petch", "Trebuchet MS", sans-serif;
    --body: "IBM Plex Sans", -apple-system, "Segoe UI", sans-serif;
    --mono: "IBM Plex Mono", ui-monospace, Menlo, monospace;
  }
  :root[data-skin="aurora"] {
    --ground: #06110D; --ground-deep: #030B07;
    --panel: #0C1D16; --panel-2: #122A20; --panel-3: #1A3A2B;
    --bezel: #1E4433; --bezel-lit: #2E5C46;
    --text: #E9F4EC; --muted: #8FAE9C; --faint: #5B7C6A;
    --accent: #53E39B; --accent-dim: #53E39B22;
    --ok: #C6F65F; --alert: #FF7A5C; --alert-line: #FF7A5C55;
    --display: Rajdhani, "Trebuchet MS", sans-serif;
    --body: Manrope, -apple-system, "Segoe UI", sans-serif;
    --mono: "Fira Code", ui-monospace, Menlo, monospace;
  }
  :root[data-skin="daybreak"] {
    --ground: #E8E3D5; --ground-deep: #D9D3C1;
    --panel: #F4F1E8; --panel-2: #ECE8DC; --panel-3: #E0DBCB;
    --bezel: #C8C1AD; --bezel-lit: #AFA68D;
    --text: #212B38; --muted: #5C6878; --faint: #8B94A2;
    --accent: #1F5EDC; --accent-dim: #1F5EDC1f;
    --ok: #168A5E; --alert: #E25822; --alert-line: #E2582255;
    --on-accent: #FFFFFF;
    --display: Oxanium, "Trebuchet MS", sans-serif;
    --body: "Red Hat Text", -apple-system, "Segoe UI", sans-serif;
    --mono: "Red Hat Mono", ui-monospace, Menlo, monospace;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--ground); color: var(--text);
    font: 15px/1.5 var(--body);
    display: flex; flex-direction: column; height: 100vh;
  }
  header {
    padding: 10px 16px; background: var(--ground-deep);
    border-bottom: 1px solid var(--bezel);
    display: flex; align-items: center; gap: 12px;
  }
  header h1 {
    font: 700 14px var(--display); margin: 0;
    letter-spacing: .08em; text-transform: uppercase;
  }
  header h1::before { content: "◆ "; color: var(--accent); }
  header .thread { color: var(--faint); font: 400 11px var(--mono); flex: 1; }
  header button {
    background: var(--panel-2); color: var(--text);
    border: 1px solid var(--bezel); border-radius: 7px;
    padding: 5px 12px; font: 600 11px var(--display);
    letter-spacing: .08em; text-transform: uppercase; cursor: pointer;
  }
  header button:hover { border-color: var(--bezel-lit); }
  header button:focus-visible, form button:focus-visible, select:focus-visible, textarea:focus-visible {
    outline: 2px solid var(--accent); outline-offset: 1px;
  }
  header #skin { color: var(--accent); }
  #log { flex: 1; overflow-y: auto; padding: 16px; }
  .msg { max-width: 820px; margin: 0 auto 12px; padding: 10px 14px; border-radius: 10px; }
  .msg.user {
    background: var(--panel-3); border: 1px solid var(--bezel-lit);
    margin-left: auto; margin-right: 0; max-width: 60%;
    border-radius: 10px 10px 3px 10px;
  }
  .msg.bot {
    background: var(--panel); border: 1px solid var(--bezel);
    border-left: 3px solid var(--accent);
    border-radius: 3px 10px 10px 10px;
  }
  .msg b { font-family: var(--display); letter-spacing: .04em; }
  .msg.bot > b:first-child { color: var(--accent); text-transform: uppercase; font-size: 13px; }
  .msg pre {
    background: var(--ground-deep); border: 1px solid var(--bezel); border-radius: 8px;
    padding: 10px; overflow-x: auto; font-size: 13px;
  }
  .msg code { font-family: var(--mono); font-size: 13px; }
  .msg a { color: var(--accent); }
  form {
    position: relative;
    display: flex; gap: 8px; padding: 12px 16px; background: var(--ground-deep);
    border-top: 1px solid var(--bezel);
  }
  textarea {
    flex: 1; resize: none; background: var(--ground); color: var(--text);
    border: 1px solid var(--bezel); border-radius: 8px; padding: 10px 12px;
    font: 14px var(--mono); height: 44px;
  }
  form > button {
    background: var(--accent); color: var(--on-accent); border: 0; border-radius: 8px;
    padding: 0 18px; font: 700 12px var(--display);
    letter-spacing: .1em; text-transform: uppercase; cursor: pointer;
  }
  form > button:hover { filter: brightness(1.08); }
  select {
    background: var(--ground); color: var(--text); border: 1px solid var(--bezel);
    border-radius: 8px; padding: 0 10px; font: 600 12px var(--display); display: none;
  }
  header select { display: none; padding: 4px 8px; font-size: 11.5px; max-width: 220px; }
  #mention {
    position: absolute; bottom: calc(100% + 6px); left: 110px;
    background: var(--panel-2); border: 1px solid var(--bezel-lit); border-radius: 8px;
    min-width: 180px; display: none; overflow: hidden;
    box-shadow: 0 6px 20px rgba(0,0,0,0.45);
  }
  #mention .item { padding: 7px 14px; cursor: pointer; font: 600 13px var(--display); }
  #mention .item.sel { background: var(--accent-dim); color: var(--accent); }
  #mention .hint { padding: 4px 14px 6px; color: var(--faint); font: 400 10.5px var(--mono); }
</style>
</head>
<body>
<header>
  <h1>codemux</h1>
  <span class="thread" id="threadLabel"></span>
  <select id="project" title="Project folder for this session" style="display:none"></select>
  <button id="skin" type="button" title="Switch color theme">Amber</button>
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
  // Theme toggle: cycles the three liveries, remembered across visits.
  const SKINS = ['amber', 'aurora', 'daybreak'];
  const skinBtn = document.getElementById('skin');
  function applySkin(name) {
    if (name === 'amber') delete document.documentElement.dataset.skin;
    else document.documentElement.dataset.skin = name;
    skinBtn.textContent = name;
    localStorage.setItem('codemux-skin', name);
  }
  applySkin(localStorage.getItem('codemux-skin') || 'amber');
  skinBtn.addEventListener('click', () => {
    const cur = localStorage.getItem('codemux-skin') || 'amber';
    applySkin(SKINS[(SKINS.indexOf(cur) + 1) % SKINS.length]);
  });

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
