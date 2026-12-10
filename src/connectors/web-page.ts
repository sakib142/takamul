/**
 * The Mission Console SPA served by the web connector. Self-contained except
 * Google Fonts. Vanilla JS over the daemon's APIs: /api/overview, /api/agents,
 * /api/projects, /api/history, /api/message, /api/events (SSE).
 */
export const PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>takamul</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600;700&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500;700&family=Rajdhani:wght@600;700&family=Manrope:wght@400;500;600&family=Fira+Code:wght@400;500&family=Oxanium:wght@600;700&family=Red+Hat+Text:wght@400;500;600&family=Red+Hat+Mono:wght@400;500&display=swap">
<style>
  :root {
    --ground: #0A1628; --ground-deep: #060E1B;
    --panel: #122036; --panel-2: #18293F; --panel-3: #1F3350;
    --bezel: #28405C; --bezel-lit: #3A5A80;
    --text: #E8EEF7; --muted: #7E92AC; --faint: #51647E;
    --accent: #FFB454; --accent-dim: #FFB45426;
    --accent2: #9BC4E8; --accent2-dim: #9BC4E822;
    --ok: #7FE8C3; --ok-dim: #7FE8C31f;
    --alert: #FF6B35; --alert-dim: #FF6B3522; --alert-line: #FF6B3555;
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
    --accent2: #C8A6FF; --accent2-dim: #C8A6FF22;
    --ok: #C6F65F; --ok-dim: #C6F65F1f;
    --alert: #FF7A5C; --alert-dim: #FF7A5C22; --alert-line: #FF7A5C55;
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
    --accent2: #0E8A80; --accent2-dim: #0E8A8022;
    --ok: #168A5E; --ok-dim: #168A5E1f;
    --alert: #E25822; --alert-dim: #E2582222; --alert-line: #E2582255;
    --on-accent: #FFFFFF;
    --display: Oxanium, "Trebuchet MS", sans-serif;
    --body: "Red Hat Text", -apple-system, "Segoe UI", sans-serif;
    --mono: "Red Hat Mono", ui-monospace, Menlo, monospace;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body {
    margin: 0; background: var(--ground); color: var(--text);
    font: 14px/1.5 var(--body);
    display: flex; flex-direction: column;
  }

  .lamp { width: 8px; height: 8px; border-radius: 99px; flex: none; background: var(--faint); }
  .lamp.ok { background: var(--ok); box-shadow: 0 0 7px var(--ok); }
  .lamp.busy { background: var(--accent); box-shadow: 0 0 8px var(--accent); animation: pulse 2s ease-in-out infinite; }
  @keyframes pulse { 50% { opacity: .55; } }
  @media (prefers-reduced-motion: reduce) { .lamp.busy, .cursor, .st-stalled, .spark .pt { animation: none !important; } }

  /* ---------- mission strip ---------- */
  .mstrip {
    display: flex; align-items: center; gap: 18px; flex: none;
    background: var(--ground-deep); border-bottom: 1px solid var(--bezel);
    padding: 9px 16px;
  }
  .mstrip .brand { display: flex; align-items: center; gap: 8px; font: 700 13px var(--display); letter-spacing: .1em; }
  .mstrip .brand .gem { color: var(--accent); }
  .mstrip .ind { display: flex; align-items: center; gap: 7px; font: 500 10px var(--mono); letter-spacing: .1em; color: var(--muted); white-space: nowrap; }
  .mstrip .clock { margin-left: auto; font: 700 12px var(--mono); color: var(--accent); letter-spacing: .06em; white-space: nowrap; }
  .mstrip .clock .lbl { color: var(--faint); font-weight: 400; margin-right: 6px; }
  .mstrip #skin {
    background: var(--panel-2); color: var(--accent); border: 1px solid var(--bezel);
    border-radius: 6px; padding: 4px 11px; cursor: pointer;
    font: 700 10px var(--display); letter-spacing: .1em; text-transform: uppercase;
  }

  /* ---------- layout ---------- */
  .fbody { flex: 1; display: grid; grid-template-columns: 200px 1fr 240px; min-height: 0; }
  .side { background: var(--ground-deep); border-right: 1px solid var(--bezel); display: flex; flex-direction: column; padding: 12px 9px; }
  .nav { display: flex; flex-direction: column; gap: 3px; }
  .nav a {
    display: flex; align-items: center; gap: 9px; color: var(--muted); text-decoration: none;
    padding: 8px 11px; border-radius: 7px; font: 600 11px var(--display);
    letter-spacing: .12em; text-transform: uppercase; border: 1px solid transparent;
  }
  .nav a:hover { color: var(--text); background: var(--panel); }
  .nav a.cur { color: var(--accent); background: var(--panel); border-color: var(--bezel); box-shadow: inset 2px 0 0 var(--accent); }
  .nav a.off { opacity: .4; cursor: default; }
  .nav a .badge { margin-left: auto; font: 700 10px var(--mono); background: var(--accent-dim); color: var(--accent); border-radius: 5px; padding: 1px 6px; }
  .side .spacer { flex: 1; }
  .key {
    display: flex; justify-content: center; align-items: center; gap: 6px;
    font: 700 11px var(--display); letter-spacing: .1em; text-transform: uppercase;
    border-radius: 8px; padding: 10px 0; cursor: pointer;
    background: var(--accent); color: var(--on-accent); border: 0;
  }
  .key:hover { filter: brightness(1.08); }
  .main { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--panel); }
  .rail { border-left: 1px solid var(--bezel); background: var(--ground-deep); padding: 14px 12px; display: flex; flex-direction: column; gap: 18px; overflow-y: auto; }
  .rail h3 { margin: 0 0 9px; font: 700 10px var(--display); letter-spacing: .2em; color: var(--faint); }
  .station {
    background: var(--panel); border: 1px solid var(--bezel); border-radius: 9px;
    padding: 9px 11px; margin-bottom: 7px;
    display: grid; grid-template-columns: auto 1fr auto; gap: 2px 10px; align-items: center;
  }
  .plate {
    grid-row: span 2; width: 34px; height: 34px; border-radius: 8px;
    display: grid; place-items: center; font: 700 9px var(--display); color: var(--on-accent);
  }
  .plate.a0 { background: var(--accent); }
  .plate.a1 { background: var(--accent2); }
  .station .nm { font: 600 12px var(--display); letter-spacing: .04em; text-transform: uppercase; }
  .station .md { grid-column: 2 / 4; font: 400 9.5px var(--mono); color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tlm { display: flex; gap: 8px; align-items: baseline; padding: 6px 2px; border-bottom: 1px solid var(--panel-2); font-size: 12px; cursor: pointer; }
  .tlm:last-child { border-bottom: 0; }
  .tlm:hover .t { color: var(--text); }
  .tlm .st { font: 700 8.5px var(--mono); border-radius: 4px; padding: 1.5px 6px; flex: none; letter-spacing: .08em; }
  .st-running { color: var(--ok); background: var(--ok-dim); }
  .st-hold { color: var(--alert); background: var(--alert-dim); }
  .st-waiting { color: var(--muted); background: var(--panel-2); }
  .st-done { color: var(--muted); background: var(--panel-2); }
  .st-stalled { color: var(--alert); background: var(--alert-dim); animation: stallpulse 1.6s ease-in-out infinite; }
  @keyframes stallpulse { 0%,100% { opacity: 1; } 50% { opacity: .55; } }
  .tlm .t { color: var(--muted); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(262px, 310px)); gap: 10px; justify-content: start; }
  .btile { display: flex; flex-direction: column; gap: 7px; text-align: left; width: 100%; font: inherit; color: var(--text);
    background: var(--ground); border: 1px solid var(--bezel); border-left: 3px solid var(--bezel); border-radius: 10px; padding: 11px 13px; cursor: pointer; }
  .btile:hover { border-color: var(--bezel-lit); }
  .btile.open { border-left-color: var(--accent); background: var(--panel-2); }
  .btile.down { border-left-color: var(--alert); }
  .bt-head { display: flex; align-items: center; gap: 8px; }
  .bt-name { font: 700 12px var(--display); letter-spacing: .08em; }
  .bt-state { margin-left: auto; font: 700 8.5px var(--display); letter-spacing: .12em; color: var(--muted); }
  .bt-state.bad { color: var(--alert); }
  .bt-mid { display: flex; align-items: flex-end; gap: 12px; }
  .bt-fig { display: flex; flex-direction: column; flex: none; }
  .bt-v { font: 700 26px var(--display); line-height: 1; }
  .bt-k { font: 600 8.5px var(--display); letter-spacing: .14em; color: var(--faint); margin-top: 3px; }
  .bt-spark { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .spark { width: 100%; max-width: 150px; height: 30px; display: block; margin-left: auto; }
  .spark .sbase { stroke: var(--bezel); stroke-width: 1; }
  .spark .sarea { fill: var(--accent); fill-opacity: .12; }
  .spark .sline { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .spark .pt { fill: var(--accent); }
  .spark .pt { stroke: var(--ground); stroke-width: 2; }
  .btile.open .spark .pt { stroke: var(--panel-2); }
  .bt-sub { font: 9.5px var(--mono); color: var(--faint); text-align: right; }
  .bt-meta { font: 11px var(--mono); color: var(--muted); display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
  .bt-meta.warn { color: var(--alert); }
  .bt-meta .who { background: var(--panel-3); border-radius: 4px; padding: 1px 6px; font-size: 10px; }
  .bt-meta .none { color: var(--faint); }
  .bt-more { font: 600 9px var(--display); letter-spacing: .12em; color: var(--accent); margin-top: 1px; }
  .abar { flex: 0 0 56px; height: 3px; background: var(--panel-2); border-radius: 2px; overflow: hidden; }
  .abar span { display: block; height: 100%; background: var(--accent); border-radius: 2px; }
  @media (max-width: 760px) { .bgrid { grid-template-columns: 1fr; } }
  .cards { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 6px; }
  .bcard { flex: 1 1 220px; min-width: 200px; background: var(--panel); border: 1px solid var(--bezel); border-radius: 10px; padding: 10px 12px; }
  .bhead { display: flex; align-items: center; gap: 8px; }
  .bname { font: 700 12px var(--display); letter-spacing: .06em; text-transform: uppercase; }
  .bstate { margin-left: auto; font: 700 8.5px var(--display); letter-spacing: .1em; color: var(--muted); }
  .bmeta { font: 11px var(--mono); color: var(--muted); margin-top: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bmeta.warn { color: var(--alert); }
  .gstrip { display: flex; align-items: center; gap: 8px; margin: 12px 0 4px; }
  .gcount { font: 11px var(--mono); color: var(--muted); }
  .ptag { font: 700 8.5px var(--display); letter-spacing: .1em; color: var(--accent); background: var(--accent-dim); border-radius: 4px; padding: 2px 6px; flex: none; }
  .srow .by { font: 10px var(--mono); color: var(--muted); }
  .arow { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--panel-2); font: 11px var(--mono); min-width: 0; }
  .arow:last-child { border-bottom: 0; }
  .arow .ok { color: var(--ok); }
  .arow .bad { color: var(--alert); }
  .arow .run { color: var(--accent); }
  .arow .apr { color: var(--text); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 1 auto; }
  .arow .ameta { color: var(--muted); white-space: nowrap; flex: none; }
  .prow { display: flex; align-items: center; gap: 8px; padding: 4px 0; font: 11px var(--mono); min-width: 0; }
  .prow .ptag { font: 700 8.5px var(--display); letter-spacing: .08em; color: var(--muted); background: var(--panel-2); border-radius: 4px; padding: 1.5px 5px; flex: none; }
  .prow .pnm { color: var(--text); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .prow .pst { margin-left: auto; color: var(--muted); white-space: nowrap; }
  .prow .lamp { flex: none; }

  /* ---------- topbar + screens ---------- */
  .topbar { display: flex; align-items: center; gap: 10px; padding: 10px 16px; border-bottom: 1px solid var(--bezel); background: var(--panel-2); min-height: 49px; }
  .crumb { font: 700 12px var(--display); letter-spacing: .1em; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chip { font: 500 10.5px var(--mono); color: var(--accent2); background: var(--accent2-dim); border: 1px solid var(--bezel); border-radius: 6px; padding: 3px 9px; white-space: nowrap; }
  .topbar .right { margin-left: auto; display: flex; gap: 8px; align-items: center; }
  .ghost {
    font: 600 10px var(--display); letter-spacing: .1em; text-transform: uppercase;
    color: var(--muted); background: var(--ground); border: 1px solid var(--bezel-lit);
    border-radius: 7px; padding: 6px 12px; cursor: pointer;
  }
  .ghost:hover { color: var(--text); }
  .ghost.stop { color: var(--alert); border-color: var(--alert-line); }
  .ghost.stop:hover { color: #fff; background: var(--alert); }
  .content { flex: 1; overflow-y: auto; padding: 18px; }
  .sect { margin: 18px 0 8px; font: 700 10px var(--display); letter-spacing: .2em; color: var(--faint); }
  .sect:first-child { margin-top: 0; }

  /* workbench */
  .gauges { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
  .gauge { display: flex; align-items: center; gap: 11px; background: var(--ground); border: 1px solid var(--bezel); border-radius: 10px; padding: 10px 12px; }
  .gauge svg { flex: none; }
  .gauge circle.track { stroke: var(--panel-3); }
  .gauge .v { font: 700 16px var(--display); font-variant-numeric: tabular-nums; line-height: 1.15; }
  .gauge .k { color: var(--faint); font: 600 8.5px var(--display); letter-spacing: .14em; }
  .alert-card {
    display: flex; align-items: center; gap: 12px; overflow: hidden;
    background: var(--ground); border: 1px solid var(--alert-line); border-radius: 10px;
    padding: 0 12px 0 0; margin-bottom: 8px;
  }
  .alert-card .hz { align-self: stretch; width: 12px; flex: none; background: repeating-linear-gradient(-45deg, var(--alert) 0 6px, var(--ground-deep) 6px 12px); }
  .alert-card .t { padding: 10px 0; min-width: 0; }
  .alert-card .t .lbl { font: 700 8.5px var(--display); letter-spacing: .18em; color: var(--alert); }
  .alert-card .t b { display: block; font-size: 13px; }
  .alert-card .t .d { color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .alert-card .ghost { flex: none; }
  .slist { border: 1px solid var(--bezel); border-radius: 10px; overflow: hidden; }
  .srow {
    display: grid; grid-template-columns: minmax(130px, 1fr) auto 2fr auto auto; gap: 12px; align-items: center;
    padding: 9px 13px; background: var(--ground); border-bottom: 1px solid var(--panel-2);
    font-size: 12.5px; cursor: pointer;
  }
  .srow:last-child { border-bottom: 0; }
  .srow:hover { background: var(--panel-2); }
  .srow .nm { font: 600 12.5px var(--display); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .srow .last { color: var(--muted); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .srow .cost { font: 500 10.5px var(--mono); color: var(--faint); }
  .pill { font: 700 8.5px var(--display); letter-spacing: .12em; border-radius: 5px; padding: 3px 8px; white-space: nowrap; }
  .minis { display: flex; }
  .minis .plate { width: 17px; height: 17px; border-radius: 5px; font-size: 6.5px; grid-row: auto; border: 2px solid var(--ground); margin-left: -5px; }
  .minis .plate:first-child { margin-left: 0; }
  .empty { color: var(--faint); font-size: 12.5px; padding: 14px 4px; }

  /* board */
  .board { display: grid; grid-template-columns: repeat(4, minmax(160px, 1fr)); gap: 10px; align-items: start; }
  .col h4 { margin: 0 0 2px; font: 700 10px var(--display); letter-spacing: .16em; display: flex; gap: 7px; align-items: center; }
  .col .colsub { font: 400 9.5px var(--mono); color: var(--faint); margin: 0 0 9px; }
  .col h4 .n { font: 700 9.5px var(--mono); background: var(--panel-2); border-radius: 5px; padding: 0 6px; }
  .c-run h4 { color: var(--ok); } .c-hold h4 { color: var(--alert); } .c-pad h4 { color: var(--accent2); } .c-done h4 { color: var(--muted); }
  .card { background: var(--ground); border: 1px solid var(--bezel); border-radius: 9px; padding: 10px 11px; margin-bottom: 9px; cursor: pointer; }
  .card:hover { border-color: var(--bezel-lit); }
  .card.running { border-left: 3px solid var(--ok); }
  .card.hold { border-left: 3px solid var(--alert); }
  .card.waiting { border-left: 3px solid var(--accent2); }
  .card .cn { font: 600 12.5px var(--display); margin-bottom: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card .cid { font: 400 9px var(--mono); color: var(--faint); }
  .card .note { font-size: 11px; color: var(--muted); margin-top: 6px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .card .meta { display: flex; align-items: center; gap: 7px; margin-top: 8px; }
  .card .meta .cost { margin-left: auto; font: 500 9.5px var(--mono); color: var(--faint); }

  /* chat (messenger layout, Dev Squad pattern) */
  .chatlog { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
  .mrow { display: flex; gap: 10px; max-width: 860px; width: 100%; margin: 0 auto; }
  .mrow.user { flex-direction: row-reverse; }
  .mrow .av {
    width: 30px; height: 30px; border-radius: 8px; flex: none; margin-top: 17px;
    display: grid; place-items: center; font: 700 9px var(--display); color: var(--on-accent);
  }
  .av.a0 { background: var(--accent); } .av.a1 { background: var(--accent2); }
  .av.you { background: var(--panel-3); color: var(--muted); border: 1px solid var(--bezel-lit); }
  .mrow .mcol { min-width: 0; max-width: 78%; display: flex; flex-direction: column; }
  .mrow.user .mcol { align-items: flex-end; }
  .mname { display: flex; gap: 8px; align-items: baseline; margin: 0 2px 3px; }
  .mname .who { font: 700 11px var(--display); letter-spacing: .08em; text-transform: uppercase; color: var(--accent); }
  .mrow.a1 .mname .who { color: var(--accent2); }
  .mrow.user .mname .who { color: var(--muted); }
  .mname .md { font: 400 9.5px var(--mono); color: var(--faint); }
  .msg { max-width: 860px; width: 100%; margin: 0 auto; }
  .bubble { padding: 10px 14px; border-radius: 10px; }
  .mrow.user .bubble {
    background: var(--panel-3); border: 1px solid var(--bezel-lit);
    border-radius: 12px 12px 4px 12px;
  }
  .mrow.bot .bubble {
    background: var(--ground); border: 1px solid var(--bezel);
    border-left: 3px solid var(--accent); border-radius: 4px 12px 12px 12px;
  }
  .mrow.bot.a1 .bubble { border-left-color: var(--accent2); }
  .bubble.hideout .tool { display: none; }
  .bubble:not(.hideout) .toolsum { display: none; }
  .toolsum { font: 400 11px var(--mono); color: var(--faint); cursor: pointer; }
  .toolsum:hover { color: var(--muted); }
  .mention { color: var(--accent2); background: var(--accent2-dim); border-radius: 5px; padding: 0 4px; font-weight: 600; }
  .sysline { text-align: center; font: 500 10.5px var(--mono); color: var(--faint); letter-spacing: .04em; padding: 2px 0; }
  .cardfoot { display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap; }
  .cfbtn {
    font: 600 9.5px var(--display); letter-spacing: .08em; text-transform: uppercase;
    color: var(--muted); background: var(--ground); border: 1px solid var(--bezel);
    border-radius: 6px; padding: 4px 10px; cursor: pointer;
  }
  .cfbtn:hover { color: var(--text); border-color: var(--bezel-lit); }
  .cfbtn.danger { color: var(--alert); border-color: var(--alert-line); }
  .cfbtn.danger:hover { color: #fff; background: var(--alert); }
  .avstack { display: flex; flex: none; }
  .avstack .av { width: 22px; height: 22px; border-radius: 6px; font-size: 7px; margin: 0 0 0 -6px; border: 2px solid var(--panel-2); display: grid; place-items: center; font-family: var(--display); font-weight: 700; color: var(--on-accent); }
  .avstack .av:first-child { margin-left: 0; }
  .chatname { cursor: pointer; }
  .chatname:hover { color: var(--accent); }
  .chatname input {
    background: var(--ground); color: var(--text); border: 1px solid var(--accent);
    border-radius: 6px; padding: 3px 8px; font: 700 12px var(--display);
    letter-spacing: .1em; text-transform: uppercase; width: 220px;
  }
  #toast {
    position: fixed; bottom: 76px; left: 50%; transform: translateX(-50%);
    background: var(--panel-2); color: var(--text); border: 1px solid var(--bezel-lit);
    border-radius: 8px; padding: 8px 16px; font: 600 11px var(--display);
    letter-spacing: .08em; display: none; z-index: 60; box-shadow: 0 10px 30px rgba(0,0,0,.4);
  }
  .ln { min-height: 6px; }
  .tool { font: 400 11.5px var(--mono); color: var(--muted); }
  .tool .ti { color: var(--accent); opacity: .75; }
  .mfoot { margin-top: 8px; padding-top: 7px; border-top: 1px dashed var(--bezel); font: 500 11px var(--mono); letter-spacing: .03em; }
  .mfoot.ok { color: var(--ok); } .mfoot.err { color: var(--alert); } .mfoot.sys { color: var(--muted); }
  .relay {
    width: fit-content; max-width: 92%; margin: 0 auto;
    display: flex; align-items: center; gap: 9px;
    border: 1px solid var(--bezel); border-radius: 8px;
    background: linear-gradient(90deg, var(--accent-dim), transparent 35%, transparent 65%, var(--accent2-dim));
    padding: 7px 14px; font-size: 12px; color: var(--muted);
  }
  .relay .hand { font: 700 8.5px var(--display); letter-spacing: .18em; color: var(--accent); border: 1px solid var(--bezel); border-radius: 4px; padding: 1px 6px; flex: none; background: var(--ground-deep); }
  .relay .from { font: 700 11px var(--display); letter-spacing: .05em; text-transform: uppercase; color: var(--accent); }
  .relay .body { min-width: 0; }
  .msg pre, .relay pre { background: var(--ground-deep); border: 1px solid var(--bezel); border-radius: 8px; padding: 10px; overflow-x: auto; font-size: 12.5px; }
  .msg code, .relay code { font-family: var(--mono); font-size: 12.5px; }
  .msg a { color: var(--accent); }

  /* composer */
  .composer { position: relative; border-top: 1px solid var(--bezel); background: var(--ground-deep); padding: 10px 14px; display: flex; gap: 8px; align-items: center; flex: none; }
  .composer select {
    background: var(--ground); color: var(--text); border: 1px solid var(--bezel);
    border-radius: 7px; padding: 8px; font: 600 11px var(--display); max-width: 160px;
  }
  .composer textarea, .composer input[type=text] {
    flex: 1; resize: none; background: var(--ground); color: var(--text);
    border: 1px solid var(--bezel); border-radius: 8px; padding: 9px 12px;
    font: 13px var(--mono); height: 40px; min-width: 60px;
  }
  .composer.readonly { gap: 10px; color: var(--muted); font: 11.5px var(--mono); }
  .composer.readonly .ro { min-width: 0; }
  .composer .send {
    background: var(--accent); color: var(--on-accent); border: 0; border-radius: 8px;
    padding: 0 16px; height: 40px; font: 700 11px var(--display);
    letter-spacing: .1em; text-transform: uppercase; cursor: pointer;
  }
  textarea:focus-visible, select:focus-visible, button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  #mention {
    position: absolute; bottom: calc(100% + 6px); left: 100px;
    background: var(--panel-2); border: 1px solid var(--bezel-lit); border-radius: 8px;
    min-width: 170px; display: none; overflow: hidden; box-shadow: 0 8px 24px rgba(0,0,0,.45);
  }
  #mention .item { padding: 7px 13px; cursor: pointer; font: 600 12.5px var(--display); }
  #mention .item.sel { background: var(--accent-dim); color: var(--accent); }
  #mention .hint { padding: 4px 13px 6px; color: var(--faint); font: 400 10px var(--mono); }
  .shortcuts { display: none; gap: 7px; padding: 8px 12px 0; overflow-x: auto; background: var(--ground-deep); }
  .sc { flex: none; font: 600 10.5px var(--mono); color: var(--muted); background: var(--panel-2); border: 1px solid var(--bezel); border-radius: 7px; padding: 5px 11px; cursor: pointer; }
  .sc.stop { color: var(--alert); border-color: var(--alert-line); }

  .cursor { display: inline-block; width: 6px; height: 13px; vertical-align: -2px; background: var(--accent); animation: blink 1.1s steps(2) infinite; }
  @keyframes blink { 50% { opacity: 0; } }

  /* folder picker modal */
  #fsOverlay {
    position: fixed; inset: 0; background: rgba(0,0,0,.55); z-index: 50;
    display: none; align-items: center; justify-content: center;
  }
  #fsOverlay.on { display: flex; }
  #fsModal {
    width: min(540px, 92vw); max-height: 76vh; display: flex; flex-direction: column;
    background: var(--panel); border: 1px solid var(--bezel-lit); border-radius: 12px;
    box-shadow: 0 30px 70px rgba(0,0,0,.6); overflow: hidden;
  }
  #fsModal .fs-head {
    padding: 12px 16px; border-bottom: 1px solid var(--bezel); background: var(--panel-2);
    font: 700 11px var(--display); letter-spacing: .14em; text-transform: uppercase;
  }
  #fsModal .fs-path {
    padding: 8px 16px; font: 500 11px var(--mono); color: var(--accent2);
    border-bottom: 1px solid var(--bezel); word-break: break-all;
    display: flex; gap: 10px; align-items: center;
  }
  #fsModal .fs-path button { flex: none; }
  #fsList { flex: 1; overflow-y: auto; padding: 6px 8px; min-height: 160px; }
  #fsList .fs-dir {
    display: flex; gap: 9px; align-items: center; padding: 7px 10px;
    border-radius: 7px; cursor: pointer; font-size: 13px;
  }
  #fsList .fs-dir:hover { background: var(--panel-2); }
  #fsList .fs-dir .ic { color: var(--faint); }
  #fsList .fs-dir.repo .ic { color: var(--accent); }
  #fsModal .fs-foot {
    display: flex; gap: 8px; padding: 12px 14px; border-top: 1px solid var(--bezel);
    background: var(--panel-2);
  }
  #fsModal .fs-foot .spacer { flex: 1; }

  @media (max-width: 760px) {
    .fbody { grid-template-columns: 1fr; }
    .side, .rail { display: none; }
    .mstrip { gap: 10px; }
    .mstrip .ind.hidesm { display: none; }
    .shortcuts { display: flex; }
    .gauges { grid-template-columns: repeat(2, 1fr); }
    .board { grid-template-columns: 1fr 1fr; }
    .mrow .mcol { max-width: 88%; }
    .topbar .chip.hidesm { display: none; }
  }
</style>
</head>
<body>
<div class="mstrip">
  <span class="brand"><span class="gem">◆</span>TAKAMUL</span>
  <span class="ind"><span class="lamp ok" id="sysLamp"></span><span id="sysTxt">SYS NOMINAL</span></span>
  <span class="ind hidesm" id="linkInd"><span class="lamp ok"></span>LINK · WEB</span>
  <span class="ind" id="crewInd"><span class="lamp" id="crewLamp"></span><span id="crewTxt">CREW</span></span>
  <button id="skin" type="button" title="Switch color theme">amber</button>
  <span class="clock"><span class="lbl">MISSION CLOCK</span><span id="clock">T+ --:--:--</span></span>
</div>
<div class="fbody">
  <aside class="side">
    <nav class="nav">
      <a href="#/work" data-r="work"><span>▦</span>Workbench</a>
      <a href="#/board" data-r="board"><span>◉</span>Sessions<span class="badge" id="navBadge" style="display:none">0</span></a>
      <a href="#/bridges" data-r="bridges"><span>⇄</span>Bridges</a>
      <a href="#/crew" data-r="crew"><span>⬡</span>Crew</a>
      <a class="off" title="Coming soon"><span>⏱</span>Schedules</a>
    </nav>
    <div class="spacer"></div>
    <button class="key" id="newSession">＋ New session</button>
  </aside>
  <div class="main" id="main"></div>
  <aside class="rail" id="rail"></aside>
</div>
<div id="toast"></div>
<div id="fsOverlay">
  <div id="fsModal">
    <div class="fs-head">Choose a project folder</div>
    <div class="fs-path"><button class="ghost" id="fsUp">↑ Up</button><span id="fsPath">roots</span></div>
    <div id="fsList"></div>
    <div class="fs-foot">
      <button class="ghost" id="fsNative" style="display:none">Open Finder dialog…</button>
      <span class="spacer"></span>
      <button class="ghost" id="fsCancel">Cancel</button>
      <button class="key" id="fsUse" style="padding:8px 16px;margin:0">Use this folder</button>
    </div>
  </div>
</div>

<script>
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  // LAN access token: arrives once as #t=<token> (printed by the daemon),
  // then lives in localStorage; appended to every API call and the SSE URL.
  var tm = /^#t=([^&]+)/.exec(location.hash || '');
  if (tm) {
    localStorage.setItem('takamul-token', decodeURIComponent(tm[1]));
    location.hash = '#/work';
  }
  var TOKEN = localStorage.getItem('takamul-token') || '';
  function api(p) {
    if (!TOKEN) return p;
    return p + (p.indexOf('?') >= 0 ? '&' : '?') + 'token=' + encodeURIComponent(TOKEN);
  }

  // Display name: who you are in the crew. Asked once, kept in localStorage,
  // sent with every message and on the event stream so others see who is here.
  var MYNAME = localStorage.getItem('takamul-name') || '';
  function ensureName() {
    if (MYNAME) return MYNAME;
    var n = (window.prompt('Your name (shown to the crew):', '') || '').slice(0, 40).trim();
    MYNAME = n || 'guest';
    localStorage.setItem('takamul-name', MYNAME);
    return MYNAME;
  }
  function withName(p) {
    return p + (p.indexOf('?') >= 0 ? '&' : '?') + 'name=' + encodeURIComponent(MYNAME || 'web');
  }

  // ---------- skins ----------
  var SKINS = ['amber', 'aurora', 'daybreak'];
  var skinBtn = $('skin');
  function applySkin(name) {
    if (name === 'amber') delete document.documentElement.dataset.skin;
    else document.documentElement.dataset.skin = name;
    skinBtn.textContent = name;
    localStorage.setItem('takamul-skin', name);
  }
  applySkin(localStorage.getItem('takamul-skin') || 'amber');
  skinBtn.addEventListener('click', function () {
    var cur = localStorage.getItem('takamul-skin') || 'amber';
    applySkin(SKINS[(SKINS.indexOf(cur) + 1) % SKINS.length]);
  });

  // ---------- shared state ----------
  var ov = null;               // /api/overview payload
  var agentNames = [];
  var presence = [];           // humans connected now: [{kind,name,since}]
  var projects = { projects: [], default: null };
  var route = { name: 'work', thread: null };
  // Per open session screen: entry roles/elements/raw html/timestamps,
  // which agents have "joined", per-message output visibility, thread meta.
  function freshChat() { return { roles: {}, els: {}, html: {}, ts: {}, joined: {}, out: {}, meta: {} }; }
  var chat = freshChat();

  var toastTimer = null;
  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.style.display = 'none'; }, 1800);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    var ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) { /* best effort */ }
    document.body.removeChild(ta);
    return Promise.resolve();
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function agentIdx(name) {
    var i = agentNames.indexOf(name);
    return i < 0 ? 0 : i % 2;
  }
  function fmtClock(ms) {
    var s = Math.floor(ms / 1000);
    var h = String(Math.floor(s / 3600)).padStart(2, '0');
    var m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    var ss = String(s % 60).padStart(2, '0');
    return 'T+ ' + h + ':' + m + ':' + ss;
  }
  function fmtAgo(ms) {
    var s = Math.floor(ms / 1000);
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    return Math.floor(s / 3600) + 'h ago';
  }

  // ---------- mission strip ----------
  var uptimeBase = 0, uptimeAt = Date.now();
  setInterval(function () {
    if (uptimeBase) $('clock').textContent = fmtClock(uptimeBase + (Date.now() - uptimeAt));
  }, 1000);

  function paintStrip() {
    if (!ov) return;
    uptimeBase = ov.uptimeMs; uptimeAt = Date.now();
    var busy = ov.sessions.some(function (s) { return s.state === 'running'; });
    var crewLamp = $('crewLamp');
    crewLamp.className = 'lamp ' + (busy ? 'busy' : 'ok');
    $('crewTxt').textContent = 'CREW ' + ov.agents.length + ' · ' + (presence || []).length + ' HERE' + (busy ? ' · WORKING' : '');
    var holds = ov.threads.filter(function (t) { return t.state === 'hold'; }).length;
    var badge = $('navBadge');
    badge.style.display = holds > 0 ? '' : 'none';
    badge.textContent = holds;
  }

  // ---------- presence & bridge health ----------
  var BRIDGE_LABEL = { connected: 'OK', connecting: 'CONNECTING', reconnecting: 'RECONNECTING', disconnected: 'OFFLINE', failed: 'DOWN' };
  function worst(connectors) {
    // connectors we care about for the LINK badge = non-web bridges.
    var order = { failed: 4, disconnected: 3, reconnecting: 2, connecting: 1, connected: 0 };
    var w = null;
    (connectors || []).forEach(function (c) {
      if (c.platform === 'web') return;
      if (!w || order[c.state] > order[w.state]) w = c;
    });
    return w;
  }
  function paintBridges(connectors) {
    var el = $('linkInd'); if (!el) return;
    var w = worst(connectors);
    if (!w) { el.innerHTML = '<span class="lamp ok"></span>LINK · WEB'; return; }
    var cls = w.state === 'connected' ? 'ok' : (w.state === 'reconnecting' || w.state === 'connecting') ? 'busy' : '';
    el.innerHTML = '<span class="lamp ' + cls + '"></span>' + esc(w.platform.toUpperCase()) + ' · ' + (BRIDGE_LABEL[w.state] || w.state.toUpperCase());
  }
  function paintPresence() {
    // Header crew count is set in paintStrip (single source of truth); here we
    // just refresh the rail roster so it updates live on connect/disconnect.
    if (ov && $('rail') && $('rail').innerHTML) {
      paintRail(route.name === 'session' ? threadKeyOf(route.thread) : null);
    }
    var ct = $('crewTxt');
    if (ct && ov) {
      ct.textContent = 'CREW ' + ov.agents.length + ' · ' + (presence || []).length + ' HERE';
    }
  }
  function presenceHtml() {
    var humans = presence || [];
    if (!humans.length) return '<div class="empty">no one connected</div>';
    return humans.map(function (p) {
      var tag = p.kind === 'telegram' ? 'TG' : p.kind === 'terminal' ? 'TERM' : 'WEB';
      return '<div class="prow"><span class="ptag">' + tag + '</span><span class="pnm">' + esc(p.name) + '</span></div>';
    }).join('');
  }
  function bridgesHtml() {
    var cs = (ov && ov.connectors) || [];
    if (!cs.length) return '<div class="empty">web only</div>';
    return cs.map(function (c) {
      var cls = c.state === 'connected' ? 'ok' : (c.state === 'reconnecting' || c.state === 'connecting') ? 'busy' : '';
      return '<div class="prow"><span class="lamp ' + cls + '"></span><span class="pnm">' + esc(c.platform) + '</span>' +
        '<span class="pst">' + (BRIDGE_LABEL[c.state] || c.state) + '</span></div>';
    }).join('');
  }

  // ---------- data ----------
  function refreshOverview() {
    return fetch(api('/api/overview')).then(function (r) { return r.json(); }).then(function (o) {
      ov = o;
      if (o.presence) { presence = o.presence; }
      paintPresence();
      paintBridges(o.connectors || []);
      paintStrip();
      // Re-render only when the data actually changed, and never out from
      // under someone mid-typing — keeps the DOM stable on idle screens.
      var sig = JSON.stringify([
        o.threads,
        o.sessions.map(function (s) { var c = Object.assign({}, s); delete c.idleMs; return c; }),
        o.stats,
        // Bridge health and who is here must re-render too, or the Bridges
        // screen goes stale until an unrelated thread changes. Only the
        // identity+state is signed — timestamps like lastInboundAt would
        // re-render on every inbound message.
        (o.connectors || []).map(function (c) { return c.platform + ':' + c.state + ':' + (c.detail || ''); }),
        (o.presence || []).map(function (p) { return p.kind + ':' + p.name; }),
      ]);
      var changed = sig !== lastSig;
      lastSig = sig;
      var ae = document.activeElement;
      var typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
      if (route.name !== 'session') { if (changed && !typing) render(); }
      else paintSessionRail();
    }).catch(function () {
      $('sysTxt').textContent = 'LINK LOST';
      $('sysLamp').className = 'lamp';
    });
  }
  setInterval(refreshOverview, 7000);

  fetch(api('/api/agents')).then(function (r) { return r.json(); }).then(function (n) {
    if (Array.isArray(n)) agentNames = n;
  });
  fetch(api('/api/projects')).then(function (r) { return r.json(); }).then(function (p) { projects = p; });

  // ---------- SSE ----------
  var lastSig = '';
  var refreshQueued = false;
  function queueRefresh() {
    if (refreshQueued) return;
    refreshQueued = true;
    setTimeout(function () { refreshQueued = false; refreshOverview(); }, 600);
  }
  // Connect with whatever name we have (or 'web'); we only *ask* on first send,
  // so the page never blocks on a dialog at load.
  var es = new EventSource(withName(api('/api/events')));
  es.onopen = function () {
    $('sysTxt').textContent = 'SYS NOMINAL';
    $('sysLamp').className = 'lamp ok';
    refreshOverview();
    if (route.name === 'session') loadHistory(route.thread);
  };
  // A dropped stream flips the lamp at once (not ~7s later on the next poll).
  es.onerror = function () {
    if (es.readyState === 2 /* CLOSED */) {
      $('sysTxt').textContent = 'LINK LOST';
      $('sysLamp').className = 'lamp';
    }
  };
  es.onmessage = function (e) {
    var ev = JSON.parse(e.data);
    if (ev.op === 'presence') { presence = ev.surfaces || []; paintPresence(); return; }
    if (route.name === 'session' && ev.thread === route.thread) {
      if (ev.op === 'post') { chat.roles[ev.id] = ev.role; chat.ts[ev.id] = ev.ts; renderEntry(ev); paintHead(); }
      if (ev.op === 'edit') renderEntry({ id: ev.id, role: chat.roles[ev.id] || 'bot', html: ev.html });
      if (ev.op === 'meta') {
        if (ev.name !== undefined) chat.meta.name = ev.name;
        if (ev.archived !== undefined) chat.meta.archived = ev.archived;
        paintHead();
      }
    }
    queueRefresh();
  };

  // ---------- routing ----------
  // A row id is a bare web id ("ab12") or a full threadKey ("telegram:55").
  function threadKeyOf(id) { return String(id).indexOf(':') >= 0 ? String(id) : 'web:' + id; }

  function parseHash() {
    var h = location.hash || '#/work';
    var m = /^#\\/session\\/([A-Za-z0-9_.:-]+)$/.exec(h);
    if (m) return { name: 'session', thread: m[1] };
    if (h === '#/board') return { name: 'board', thread: null };
    if (h === '#/bridges') return { name: 'bridges', thread: null };
    if (h === '#/crew') return { name: 'crew', thread: null };
    return { name: 'work', thread: null };
  }
  window.addEventListener('hashchange', function () { route = parseHash(); render(); });
  $('newSession').addEventListener('click', function () {
    location.hash = '#/session/t' + Date.now().toString(36);
  });
  document.querySelectorAll('.nav a[data-r]').forEach(function (a) {
    a.addEventListener('click', function () { /* hashchange handles it */ });
  });

  function navCurrent() {
    document.querySelectorAll('.nav a[data-r]').forEach(function (a) {
      a.classList.toggle('cur', a.dataset.r === route.name || (route.name === 'session' && a.dataset.r === 'board'));
    });
  }

  // ---------- rail ----------
  function stationHtml(a, i, status) {
    return '<div class="station"><span class="plate a' + (i % 2) + '">' + esc(a.name.slice(0, 3).toUpperCase()) + '</span>' +
      '<span class="nm">' + esc(a.name) + '</span>' +
      '<span class="lamp ' + (status === 'running' ? 'busy' : '') + '"></span>' +
      '<span class="md">' + esc(a.model || a.runner) + (status === 'running' ? ' · WORKING' : ' · STANDBY') + '</span></div>';
  }
  function agentStatus(name, threadKey) {
    if (!ov) return 'idle';
    var list = ov.sessions.filter(function (s) {
      return s.agent === name && (!threadKey || s.threadKey === threadKey);
    });
    return list.some(function (s) { return s.state === 'running'; }) ? 'running' : 'idle';
  }
  function telemetryHtml(threads) {
    if (!threads.length) return '<div class="empty">No sessions yet.</div>';
    return threads.slice(0, 6).map(function (t) {
      return '<div class="tlm" data-open="' + esc(t.id) + '"><span class="st st-' + t.state + '">' +
        ({ running: 'FLT', hold: 'YOU', waiting: 'PAD', done: 'END' }[t.state] || '·') +
        '</span><span class="t">' + esc(t.name) + '</span></div>';
    }).join('');
  }
  function paintRail(threadKey) {
    if (!ov) { $('rail').innerHTML = ''; return; }
    var crew = ov.agents.map(function (a, i) { return stationHtml(a, i, agentStatus(a.name, threadKey)); }).join('');
    var h = '<div><h3>' + (threadKey ? 'CREW · THIS SESSION' : 'CREW STATIONS') + '</h3>' + crew + '</div>';
    h += '<div><h3>WHO\\'S HERE</h3>' + presenceHtml() + '</div>';
    h += '<div><h3>BRIDGES</h3>' + bridgesHtml() + '</div>';
    h += '<div><h3>TELEMETRY</h3>' + telemetryHtml(ov.threads) + '</div>';
    $('rail').innerHTML = h;
    bindOpeners($('rail'));
  }
  function paintSessionRail() { paintRail(threadKeyOf(route.thread)); paintHead(); }
  function bindOpeners(root) {
    root.querySelectorAll('[data-open]').forEach(function (el) {
      el.addEventListener('click', function () { location.hash = '#/session/' + el.dataset.open; });
    });
  }

  // ---------- screens ----------
  function render() {
    route = parseHash();
    navCurrent();
    if (route.name === 'work') renderWork();
    else if (route.name === 'board') renderBoard();
    else if (route.name === 'bridges') renderBridges();
    else if (route.name === 'crew') renderCrew();
    else renderSession();
    if (route.name === 'session') paintSessionRail(); else paintRail(null);
  }

  function gauge(color, frac, value, label) {
    color = String(color).trim();
    var dash = Math.max(2, Math.round(107 * Math.min(1, frac)));
    return '<div class="gauge"><svg width="40" height="40" viewBox="0 0 44 44">' +
      '<circle class="track" cx="22" cy="22" r="17" fill="none" stroke-width="5"></circle>' +
      '<circle cx="22" cy="22" r="17" fill="none" stroke="' + color + '" stroke-width="5" stroke-linecap="round" stroke-dasharray="' + dash + ' 107" transform="rotate(-90 22 22)"></circle>' +
      '</svg><span><span class="v">' + value + '</span><br><span class="k">' + label + '</span></span></div>';
  }

  /**
   * Sparkline for a stat tile: 2px line, ~10% area wash, an end marker ringed
   * in the surface colour, and a hairline baseline. No axis, no gridlines and
   * no per-point numbers — the card's own text carries the values.
   * Degrades to a flat baseline when the bridge has had no activity.
   */
  function sparkline(points) {
    var W = 116, H = 30, PAD = 3;
    var n = points.length;
    var max = Math.max.apply(null, points);
    var base = H - PAD;
    if (!n || max <= 0) {
      return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
        '<line x1="0" y1="' + base + '" x2="' + W + '" y2="' + base + '" class="sbase"></line></svg>';
    }
    var stepX = n > 1 ? (W - PAD * 2) / (n - 1) : 0;
    var span = base - PAD;
    var xy = points.map(function (v, i) {
      var x = PAD + stepX * i;
      var y = base - (v / max) * span;
      return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    });
    var line = xy.map(function (p, i) { return (i ? 'L' : 'M') + p[0] + ' ' + p[1]; }).join(' ');
    var area = line + ' L' + xy[n - 1][0] + ' ' + base + ' L' + xy[0][0] + ' ' + base + ' Z';
    var end = xy[n - 1];
    return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<line x1="0" y1="' + base + '" x2="' + W + '" y2="' + base + '" class="sbase"></line>' +
      '<path class="sarea" d="' + area + '"></path>' +
      '<path class="sline" d="' + line + '"></path>' +
      '<circle class="pt" cx="' + end[0] + '" cy="' + end[1] + '" r="2.6"></circle>' +
      '</svg>';
  }

  /** Bucket turn start times into N slots covering the last H hours. */
  function bucketTurns(turns, hours, buckets) {
    var out = [], i;
    for (i = 0; i < buckets; i++) out.push(0);
    var span = hours * 3600000;
    var now = Date.now();
    var start = now - span;
    turns.forEach(function (t) {
      if (!t.startedAt || t.startedAt < start) return;
      var idx = Math.floor(((t.startedAt - start) / span) * buckets);
      if (idx < 0) idx = 0;
      if (idx > buckets - 1) idx = buckets - 1;
      out[idx] += 1;
    });
    return out;
  }

  /** The status pill shared by every screen that lists threads. */
  function statePill(t) {
    var cls = t.stalled ? 'st-stalled' : { running: 'st-running', hold: 'st-hold', waiting: 'st-waiting', done: 'st-done' }[t.state];
    var txt = t.stalled ? 'STALLED?' : { running: 'IN FLIGHT', hold: 'HOLD', waiting: 'ON PAD', done: 'SPLASHDOWN' }[t.state];
    return '<span class="pill ' + cls + '">' + txt + '</span>';
  }

  function renderWork() {
    if (!ov) { $('main').innerHTML = '<div class="content"><div class="empty">Connecting…</div></div>'; return; }
    var running = ov.threads.filter(function (t) { return t.state === 'running'; }).length;
    var holds = ov.threads.filter(function (t) { return t.state === 'hold'; });
    var css = getComputedStyle(document.documentElement);
    var h = '<div class="topbar"><span class="crumb">Workbench</span>' +
      '<span class="chip">' + esc(projects.default || (projects.projects.length + ' projects')) + '</span>' +
      '<div class="right"><span class="chip" style="color:var(--muted);background:var(--ground)">daemon ' + fmtClock(ov.uptimeMs).slice(3) + '</span></div></div>';
    h += '<div class="content">';
    h += '<div class="gauges">' +
      gauge(css.getPropertyValue('--ok'), 1, ov.agents.length + '/' + ov.agents.length, 'CREW ONLINE') +
      gauge(css.getPropertyValue('--accent'), ov.maxConcurrent ? running / ov.maxConcurrent : 0, running + '/' + ov.maxConcurrent, 'IN FLIGHT') +
      gauge(css.getPropertyValue('--alert'), Math.min(1, holds.length / 3), String(holds.length), 'ON HOLD — YOU') +
      gauge(css.getPropertyValue('--accent2'), Math.min(1, ov.stats.spendUsd / 20), '$' + ov.stats.spendUsd.toFixed(2), 'SPEND · SINCE START') +
      '</div>';
    if (holds.length) {
      h += '<div class="sect">ACTION REQUIRED</div>';
      holds.forEach(function (t) {
        h += '<div class="alert-card"><div class="hz"></div><div class="t">' +
          '<span class="lbl">HOLD · AWAITING YOU</span><b>' + esc(t.name) + '</b>' +
          '<div class="d">' + esc(t.preview) + ' · ' + fmtAgo(Date.now() - t.lastActivity) + '</div></div>' +
          '<button class="ghost" data-open="' + esc(t.id) + '">Open session</button></div>';
      });
    }
    h += '<div class="sect">FLIGHT LOG</div>';
    if (!ov.threads.length) h += '<div class="empty">No sessions yet — launch a task below or press ＋ New session.</div>';
    else {
      h += '<div class="slist">';
      ov.threads.slice(0, 12).forEach(function (t) {
        var pillCls = t.stalled ? 'st-stalled' : { running: 'st-running', hold: 'st-hold', waiting: 'st-waiting', done: 'st-done' }[t.state];
        var pillTxt = t.stalled ? 'STALLED?' : { running: 'IN FLIGHT', hold: 'HOLD', waiting: 'ON PAD', done: 'SPLASHDOWN' }[t.state];
        h += '<div class="srow" data-open="' + esc(t.id) + '"><span class="nm">' + (t.platform && t.platform !== 'web' ? platTag(t.platform) + ' ' : '') + esc(t.name) + '</span>' +
          '<span class="minis">' + t.agents.map(function (a) { return '<span class="plate a' + agentIdx(a) + '">' + esc(a.slice(0, 3).toUpperCase()) + '</span>'; }).join('') + '</span>' +
          '<span class="last">' + esc(t.preview) + '</span>' +
          '<span class="cost">' + (t.costUsd ? '$' + t.costUsd.toFixed(2) : '') + '</span>' +
          '<span class="pill ' + pillCls + '">' + pillTxt + '</span></div>';
      });
      h += '</div>';
    }
    h += '<div class="sect">LAUNCH A TASK</div>';
    h += '<div class="composer" style="border:1px solid var(--bezel);border-radius:10px">' +
      '<select id="qAgent"></select><select id="qProject"></select>' +
      '<input type="text" id="qText" placeholder="Describe a task…">' +
      '<button class="send" id="qGo">Launch</button></div>';
    h += '</div>';
    $('main').innerHTML = h;
    bindOpeners($('main'));
    fillAgentSelect($('qAgent'));
    fillProjectSelect($('qProject'));
    $('qGo').addEventListener('click', launchTask);
    $('qText').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); launchTask(); } });
  }

  function launchTask() {
    var text = $('qText').value.trim();
    if (!text) return;
    var id = 't' + Date.now().toString(36);
    postMessage(id, text, $('qAgent').value || undefined, $('qProject').value || undefined)
      .then(function () {
        sessionStorage.setItem('takamul-project-' + id, $('qProject').value || '');
        location.hash = '#/session/' + id;
      });
  }

  function renderBoard() {
    if (!ov) { $('main').innerHTML = ''; return; }
    var cols = [
      { key: 'running', cls: 'c-run', title: 'IN FLIGHT', sub: 'running now' },
      { key: 'hold', cls: 'c-hold', title: 'HOLD', sub: 'needs your call' },
      { key: 'waiting', cls: 'c-pad', title: 'ON PAD', sub: 'queued' },
      { key: 'done', cls: 'c-done', title: 'SPLASHDOWN', sub: 'completed' },
    ];
    var h = '<div class="topbar"><span class="crumb">Sessions / Board</span></div><div class="content"><div class="board">';
    cols.forEach(function (c) {
      var items = ov.threads.filter(function (t) { return t.state === c.key; });
      h += '<div class="col ' + c.cls + '"><h4>' + c.title + ' <span class="n">' + items.length + '</span></h4><p class="colsub">' + c.sub + '</p>';
      items.forEach(function (t) {
        h += '<div class="card ' + c.key + '" data-open="' + esc(t.id) + '"><div class="cn">' + esc(t.name) + '</div>' +
          '<div class="cid">#' + esc(t.id) + '</div><div class="note">' + esc(t.preview) + '</div>' +
          '<div class="meta"><span class="minis">' + t.agents.map(function (a) { return '<span class="plate a' + agentIdx(a) + '">' + esc(a.slice(0, 3).toUpperCase()) + '</span>'; }).join('') + '</span>' +
          '<span class="cost">' + (t.costUsd ? '$' + t.costUsd.toFixed(2) : '') + ' · ' + fmtAgo(Date.now() - t.lastActivity) + '</span></div></div>';
      });
      if (!items.length) h += '<div class="empty">—</div>';
      h += '</div>';
    });
    h += '</div></div>';
    $('main').innerHTML = h;
    bindOpeners($('main'));
  }

  function renderCrew() {
    if (!ov) { $('main').innerHTML = ''; return; }
    var h = '<div class="topbar"><span class="crumb">Crew</span></div><div class="content">';
    ov.agents.forEach(function (a, i) {
      var sess = ov.sessions.filter(function (s) { return s.agent === a.name; });
      var cost = sess.reduce(function (x, s) { return x + s.costUsd; }, 0);
      var turns = sess.reduce(function (x, s) { return x + s.turns; }, 0);
      var busy = sess.some(function (s) { return s.state === 'running'; });
      h += '<div class="station" style="max-width:520px"><span class="plate a' + (i % 2) + '">' + esc(a.name.slice(0, 3).toUpperCase()) + '</span>' +
        '<span class="nm">' + esc(a.name) + '</span><span class="lamp ' + (busy ? 'busy' : '') + '"></span>' +
        '<span class="md">runner ' + esc(a.runner) + (a.model ? ' · model ' + esc(a.model) : ' · default model') +
        ' · ' + turns + ' turns · $' + cost.toFixed(2) + '</span></div>';
    });
    h += '<div class="empty">Agents are defined in the config file ("agents" section): name, runner, optional model.</div></div>';
    $('main').innerHTML = h;
  }

  // ---------- bridges screen: what every connected bridge is doing ----------
  var PLAT_LABEL = { web: 'WEB', telegram: 'TELEGRAM', slack: 'SLACK', terminal: 'TERMINAL' };
  function platTag(p) { return '<span class="ptag">' + esc(PLAT_LABEL[p] || String(p).toUpperCase()) + '</span>'; }

  // Turn history for the sparklines, refreshed with the screen. Kept at module
  // scope so a re-render paints instantly instead of flashing empty charts.
  var turnCache = [];
  var turnSig = '';
  var turnsInFlight = false;
  var bridgeOpen = null;   // which bridge card is expanded (null = none)

  function bridgePeople(platform) {
    return (presence || []).filter(function (p) {
      return p.kind === platform || (platform === 'web' && p.kind === 'terminal');
    });
  }

  function renderBridges() {
    if (!ov) { $('main').innerHTML = ''; return; }
    var cs = ov.connectors || [];
    var threads = ov.threads || [];
    var h = '<div class="topbar"><span class="crumb">Bridges</span>' +
      '<span class="chip">' + cs.length + ' connected</span>' +
      '<div class="right"><span class="chip" style="color:var(--muted);background:var(--ground)">daemon ' +
      fmtClock(ov.uptimeMs).slice(3) + '</span></div></div><div class="content">';

    if (!cs.length) {
      h += '<div class="empty">No bridges configured. Add a telegram or slack block to the config.</div></div>';
      $('main').innerHTML = h;
      return;
    }

    // One stat tile per bridge — small multiples, so bridges compare by shape.
    h += '<div class="bgrid">';
    cs.forEach(function (c) {
      var rows = threads.filter(function (t) { return t.platform === c.platform; });
      var running = rows.filter(function (t) { return t.state === 'running'; }).length;
      var spend = rows.reduce(function (a, t) { return a + (t.costUsd || 0); }, 0);
      var mine = turnCache.filter(function (t) { return t.platform === c.platform; });
      var pts = bucketTurns(mine, 24, 12);
      var total = pts.reduce(function (a, b) { return a + b; }, 0);
      var people = bridgePeople(c.platform);
      var cls = c.state === 'connected' ? 'ok' : (c.state === 'reconnecting' || c.state === 'connecting') ? 'busy' : '';
      var down = c.state === 'failed' || c.state === 'disconnected';
      var open = bridgeOpen === c.platform;

      h += '<button class="btile' + (open ? ' open' : '') + (down ? ' down' : '') + '" data-bridge="' + esc(c.platform) +
        '" data-desired="' + (open ? '0' : '1') + '" aria-expanded="' + (open ? 'true' : 'false') + '">' +
        '<span class="bt-head"><span class="lamp ' + cls + '"></span>' +
        '<span class="bt-name">' + esc(PLAT_LABEL[c.platform] || c.platform.toUpperCase()) + '</span>' +
        '<span class="bt-state' + (down ? ' bad' : '') + '">' + esc(BRIDGE_LABEL[c.state] || c.state) + '</span></span>' +

        '<span class="bt-mid">' +
          '<span class="bt-fig"><span class="bt-v">' + rows.length + '</span>' +
          '<span class="bt-k">SESSION' + (rows.length === 1 ? '' : 'S') + '</span></span>' +
          '<span class="bt-spark">' + sparkline(pts) +
          '<span class="bt-sub">' + (total ? total + ' turn' + (total === 1 ? '' : 's') + ' · 24h' : 'no activity yet') + '</span></span>' +
        '</span>' +

        '<span class="bt-meta">' + running + ' running · $' + spend.toFixed(2) +
        (c.lastInboundAt ? ' · last ' + fmtAgo(Date.now() - c.lastInboundAt) : '') + '</span>' +
        '<span class="bt-meta">' + (people.length
          ? people.map(function (p) { return '<span class="who">' + esc(p.name) + '</span>'; }).join('')
          : '<span class="none">no one connected</span>') + '</span>' +
        (c.detail ? '<span class="bt-meta warn">' + esc(c.detail) + '</span>' : '') +
        '<span class="bt-more">' + (open ? 'Hide sessions ▲' : 'Show sessions ▼') + '</span>' +
        '</button>';
    });
    h += '</div>';

    // Inline detail for the opened bridge, full width beneath the grid.
    if (bridgeOpen) {
      var rows = threads.filter(function (t) { return t.platform === bridgeOpen; });
      h += '<div class="sect">' + esc((PLAT_LABEL[bridgeOpen] || bridgeOpen).toUpperCase()) + ' · SESSIONS</div>';
      if (!rows.length) h += '<div class="empty">No sessions on this bridge yet.</div>';
      else {
        h += '<div class="slist">';
        rows.forEach(function (t) {
          h += '<div class="srow" data-open="' + esc(t.id) + '"><span class="nm">' + esc(t.name) + '</span>' +
            '<span class="minis">' + (t.lastAuthor ? '<span class="by">' + esc(t.lastAuthor) + '</span>' : '') + '</span>' +
            '<span class="last">' + esc(t.preview) + '</span>' +
            '<span class="cost">' + (t.costUsd ? '$' + t.costUsd.toFixed(2) : '') + '</span>' +
            statePill(t) + '</div>';
        });
        h += '</div>';
      }
      h += '<div class="sect">' + esc((PLAT_LABEL[bridgeOpen] || bridgeOpen).toUpperCase()) + ' · RECENT TURNS</div>' +
        '<div id="bfeed"><div class="empty">loading…</div></div>';
    }

    h += '<div class="sect">ACTIVITY · ALL BRIDGES</div><div id="feed"><div class="empty">loading…</div></div>';
    h += '</div>';
    $('main').innerHTML = h;
    bindOpeners($('main'));
    $('main').querySelectorAll('[data-bridge]').forEach(function (b) {
      b.addEventListener('click', function () {
        // Absolute desired state, never a flip — safe against a stale click
        // landing after a background re-render.
        bridgeOpen = b.dataset.desired === '1' ? b.dataset.bridge : null;
        renderBridges();
      });
    });
    loadActivity();
  }

  /** Paint a list of turns into a container as a scannable timeline. */
  function feedHtml(turns) {
    if (!turns.length) return '<div class="empty">No turns recorded yet.</div>';
    var slowest = turns.reduce(function (m, t) { return Math.max(m, t.durationMs || 0); }, 0);
    return turns.map(function (t) {
      var dur = t.durationMs ? Math.round(t.durationMs / 100) / 10 + 's' : '';
      var mark = t.ok === true ? '<span class="ok">✓</span>' : t.ok === false ? '<span class="bad">✗</span>' : '<span class="run">▍</span>';
      var pct = slowest && t.durationMs ? Math.max(3, Math.round((t.durationMs / slowest) * 100)) : 0;
      var tools = (t.tools || []).length ? (t.tools.length + ' tool' + (t.tools.length === 1 ? '' : 's')) : '';
      return '<div class="arow" title="' + esc(t.prompt) + '">' + mark + platTag(t.platform) +
        '<span class="apr">' + esc(t.prompt) + '</span>' +
        '<span class="abar"><span style="width:' + pct + '%"></span></span>' +
        '<span class="ameta">' + esc(t.author || '') + (t.author ? ' · ' : '') + esc(t.agent) +
        (tools ? ' · ' + tools : '') + (dur ? ' · ' + dur : '') +
        (t.costUsd ? ' · $' + t.costUsd.toFixed(2) : '') +
        (t.error ? ' · ' + esc(t.error) : '') +
        ' · ' + fmtAgo(Date.now() - t.startedAt) + '</span></div>';
    }).join('');
  }

  /**
   * Fetch the turn ledger, then repaint the screen only when the data actually
   * changed. The change guard is what makes this safe to call from inside
   * renderBridges: a second identical fetch ends the cycle instead of looping.
   */
  function loadActivity() {
    if (turnsInFlight) return;
    turnsInFlight = true;
    fetch(api('/api/activity?limit=200')).then(function (r) { return r.json(); }).then(function (d) {
      turnsInFlight = false;
      var turns = d.turns || [];
      var sig = turns.length + ':' + (turns[0] ? turns[0].id + ':' + (turns[0].ok === undefined ? 'run' : 'done') : '');
      var changed = sig !== turnSig;
      turnSig = sig;
      turnCache = turns;
      if (changed && route.name === 'bridges') { renderBridges(); return; }
      var el = $('feed');
      if (el) el.innerHTML = feedHtml(turns.slice(0, 40));
      var bf = $('bfeed');
      if (bf && bridgeOpen) {
        bf.innerHTML = feedHtml(turns.filter(function (t) { return t.platform === bridgeOpen; }).slice(0, 25));
      }
    }).catch(function () { turnsInFlight = false; });
  }

  // ---------- session screen (group-chat layout, Dev Squad pattern) ----------
  function sessionName() {
    if (chat.meta && chat.meta.name) return chat.meta.name;
    var t = ov && ov.threads.find(function (x) { return x.id === route.thread; });
    return t ? t.name : route.thread;
  }
  function renderSession() {
    chat = freshChat();
    var h = '<div class="topbar"><span class="avstack" id="sAv"><span class="av you">YOU</span></span>' +
      '<span class="crumb chatname" id="sName" title="Click to rename">' + esc(sessionName()) + '</span>' +
      '<span class="chip hidesm" id="sMembers"></span>' +
      '<span class="chip hidesm" id="sCost"></span>' +
      '<div class="right"><button class="ghost stop" id="abort">■ Stop</button>' +
      '<button class="ghost" id="closeS" title="Stops the crew and archives this session — the transcript stays">✕ Close session</button></div></div>';
    h += '<div class="chatlog" id="log"></div>';
    // A chat-platform session is read-only here: the console shows the whole
    // transcript, but replies belong in the app the conversation lives in.
    var foreign = String(route.thread).indexOf(':') >= 0;
    if (foreign) {
      var plat = String(route.thread).split(':')[0];
      h += '<div class="composer readonly">' + platTag(plat) +
        '<span class="ro">Read-only here — reply in ' + esc(PLAT_LABEL[plat] || plat) +
        '. This console shows the full transcript.</span></div>';
    } else {
    h += '<div class="shortcuts">' +
      '<button class="sc stop" data-send="stop">■ stop</button>' +
      agentNames.map(function (n) { return '<button class="sc" data-ins="@' + esc(n) + ' ">@' + esc(n) + '</button>'; }).join('') +
      '</div>';
    h += '<div class="composer"><div id="mention"></div>' +
      '<select id="cAgent"></select><select id="cProject" title="Project for this session"></select>' +
      '<textarea id="cText" placeholder="Message the crew… (Enter to send, Shift+Enter for newline)"></textarea>' +
      '<button class="send" id="cGo">Transmit</button></div>';
    }
    $('main').innerHTML = h;

    // Header controls exist for every session, chat-platform ones included.
    var abortBtn = $('abort');
    if (abortBtn) abortBtn.addEventListener('click', function () { postMessage(route.thread, 'stop'); });
    var closeBtn = $('closeS');
    if (closeBtn) closeBtn.addEventListener('click', closeSession);
    var nameEl = $('sName');
    if (nameEl) nameEl.addEventListener('click', startRename);

    if (!foreign) {
      fillAgentSelect($('cAgent'));
      fillProjectSelect($('cProject'));
      var saved = sessionStorage.getItem('takamul-project-' + route.thread);
      if (saved) $('cProject').value = saved;
      $('cProject').addEventListener('change', function () {
        sessionStorage.setItem('takamul-project-' + route.thread, $('cProject').value);
      });
      $('main').querySelectorAll('[data-send]').forEach(function (b) {
        b.addEventListener('click', function () { postMessage(route.thread, b.dataset.send); });
      });
      $('main').querySelectorAll('[data-ins]').forEach(function (b) {
        b.addEventListener('click', function () {
          var inp = $('cText');
          inp.value = b.dataset.ins + inp.value;
          inp.focus();
        });
      });
      wireComposer();
    }
    // The transcript loads for every session — this is what the console is for.
    loadHistory(route.thread);
  }

  /** Chat header: avatar stack, name, member count, cost — all derived state. */
  function paintHead() {
    if (route.name !== 'session') return;
    var n = $('sName');
    if (n && !n.querySelector('input')) n.textContent = sessionName();
    var names = Object.keys(chat.joined);
    var av = $('sAv');
    if (av) {
      av.innerHTML = '<span class="av you">YOU</span>' + names.map(function (a) {
        return '<span class="av a' + agentIdx(a) + '">' + esc(a.slice(0, 3).toUpperCase()) + '</span>';
      }).join('');
    }
    var m = $('sMembers');
    if (m) m.textContent = (1 + names.length) + ' member' + (names.length ? 's' : '') + (chat.meta.archived ? ' · closed' : '');
    if (!ov) return;
    var key = threadKeyOf(route.thread);
    var sess = ov.sessions.filter(function (s) { return s.threadKey === key; });
    var cost = sess.reduce(function (x, s) { return x + s.costUsd; }, 0);
    var turns = sess.reduce(function (x, s) { return x + s.turns; }, 0);
    var el = $('sCost');
    if (el) el.textContent = turns ? turns + ' turns · $' + cost.toFixed(2) : 'new session';
  }

  function startRename() {
    var n = $('sName');
    if (!n || n.querySelector('input')) return;
    var cur = sessionName();
    n.innerHTML = '<input maxlength="48">';
    var inp = n.querySelector('input');
    inp.value = cur;
    inp.focus();
    inp.select();
    var done = false;
    function finish(save) {
      if (done) return;
      done = true;
      var v = inp.value.trim();
      if (!save || !v || v === cur) { n.textContent = sessionName(); return; }
      n.textContent = v; // optimistic; confirmed below
      fetch(api('/api/thread/rename'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ thread: route.thread, name: v }),
      }).then(function (r) { return r.json(); }).then(function (d) {
        if (d && d.name) chat.meta.name = d.name;
        paintHead();
        toast('Session renamed');
      }).catch(function () { n.textContent = sessionName(); });
    }
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') finish(false);
      e.stopPropagation();
    });
    inp.addEventListener('blur', function () { finish(false); });
    inp.addEventListener('click', function (e) { e.stopPropagation(); });
  }

  function closeSession() {
    fetch(api('/api/thread/close'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ thread: route.thread }),
    }).then(function () {
      toast('Session closed — transcript kept');
      location.hash = '#/work';
    });
  }

  function loadHistory(thread) {
    fetch(api('/api/history?thread=' + encodeURIComponent(thread)))
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var entries = Array.isArray(d) ? d : (d.entries || []);
        var log = $('log');
        if (!log) return;
        log.innerHTML = '';
        chat = freshChat();
        if (!Array.isArray(d)) {
          if (d.name) chat.meta.name = d.name;
          chat.meta.archived = !!d.archived;
        }
        entries.forEach(function (e) { chat.roles[e.id] = e.role; chat.ts[e.id] = e.ts; renderEntry(e); });
        if (chat.meta.archived) {
          var s = document.createElement('div');
          s.className = 'sysline';
          s.textContent = '— session closed · sending a message reopens it —';
          log.appendChild(s);
        }
        paintHead();
      });
  }

  // Presentation heuristics over rendered HTML (structured agent metadata is
  // a later seam change): leading <b>name</b> → agent message row; leading
  // <b>name:</b> → COMM RELAY pill; ✓/✗ lines → mission footers; ⚙︎ lines →
  // telemetry tool lines (collapsible). @agent in bodies → mention chips.
  function mentionize(seg) {
    if (!agentNames.length) return seg;
    return seg.replace(/@([a-zA-Z0-9_-]+)/g, function (m, n) {
      return agentNames.indexOf(n) >= 0 ? '<span class="mention">@' + n + '</span>' : m;
    });
  }
  function decorate(html) {
    var tools = 0;
    var parts = html.split(/(<pre>[\\s\\S]*?<\\/pre>)/);
    var out = parts.map(function (seg) {
      if (seg.indexOf('<pre>') === 0) return seg;
      return mentionize(seg).split('\\n').map(function (line) {
        if (/^⚙︎ /.test(line)) { tools++; return '<div class="tool"><span class="ti">▸</span> ' + line.slice(2) + '</div>'; }
        if (/^✓ /.test(line)) return '<div class="mfoot ok">✓ COMPLETE · ' + line.slice(2) + '</div>';
        if (/^✗ /.test(line)) return '<div class="mfoot err">✗ ' + line.slice(2) + '</div>';
        if (/^(🛑|⚠|📁|⏳) /.test(line)) return '<div class="mfoot sys">' + line + '</div>';
        if (line.trim() === '') return '<div class="ln"></div>';
        return '<div class="ln">' + line + '</div>';
      }).join('');
    }).join('');
    var sum = tools > 0
      ? '<div class="toolsum">▸ ' + tools + ' tool step' + (tools === 1 ? '' : 's') + ' · output hidden</div>'
      : '';
    return { body: sum + out, tools: tools };
  }
  function agentModel(name) {
    var a = ov && ov.agents.find(function (x) { return x.name === name; });
    return a ? a.model || a.runner : '';
  }
  /** A finished bot message carries a ✓/✗/system footer line. */
  function isFinalHtml(html) {
    return /(^|\\n)(✓|✗|🛑|⚠|📁|⏳) /.test(html);
  }
  function fmtTs(id) {
    var ts = chat.ts[id];
    return ts ? fmtAgo(Date.now() - ts) : '';
  }
  /** First message from an agent in this view gets a "joined" system line. */
  function joinLine(log, el, name) {
    if (chat.joined[name]) return;
    chat.joined[name] = true;
    var j = document.createElement('div');
    j.className = 'sysline';
    j.textContent = name + ' joined the chat';
    log.insertBefore(j, el);
  }
  function wireCard(el, id) {
    el.querySelectorAll('[data-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        var act = b.dataset.act;
        if (act === 'toggle') {
          // Absolute desired state, never "flip" (botmux: stale-click-safe).
          chat.out[id] = b.dataset.desired === '1';
          renderEntry({ id: id, role: 'bot', html: chat.html[id] }, true);
        } else if (act === 'term') {
          copyText('takamul chat ' + route.thread).then(function () {
            toast('Attach command copied — paste it in a terminal');
          });
        } else if (act === 'stop') {
          postMessage(route.thread, 'stop');
        }
      });
    });
    el.querySelectorAll('.toolsum').forEach(function (s) {
      s.addEventListener('click', function () {
        chat.out[id] = true;
        renderEntry({ id: id, role: 'bot', html: chat.html[id] }, true);
      });
    });
  }
  function renderEntry(e, noScroll) {
    var log = $('log');
    if (!log) return;
    chat.html[e.id] = e.html;
    var el = chat.els[e.id];
    if (!el) {
      el = document.createElement('div');
      chat.els[e.id] = el;
      log.appendChild(el);
    }
    var html = e.html;
    if (e.role === 'user') {
      el.className = 'mrow user';
      var who = e.author || 'You';
      var mine = MYNAME && e.author === MYNAME;
      var initials = (who === 'You' ? 'YOU' : who.replace(/^@/, '').slice(0, 3).toUpperCase());
      el.innerHTML = '<span class="av you">' + esc(initials) + '</span><div class="mcol">' +
        '<div class="mname"><span class="who">' + esc(mine ? who + ' (you)' : who) + '</span><span class="md">' + fmtTs(e.id) + '</span></div>' +
        '<div class="bubble">' + mentionize(html) + '</div></div>';
    } else {
      var relay = /^<b>([A-Za-z0-9_-]+):<\\/b>\\s*([\\s\\S]*)$/.exec(html);
      if (relay && agentNames.indexOf(relay[1]) >= 0) {
        joinLine(log, el, relay[1]);
        el.className = 'msg';
        el.innerHTML = '<div class="relay"><span class="hand">COMM RELAY</span>' +
          '<span class="from" style="color:var(--accent' + (agentIdx(relay[1]) ? '2' : '') + ')">' + esc(relay[1]) + '</span>' +
          '<span class="body">' + mentionize(relay[2]) + '</span></div>';
      } else {
        var lab = /^<b>([A-Za-z0-9_-]+)<\\/b>\\s*([\\s\\S]*)$/.exec(html);
        var who = null, body = html;
        if (lab && agentNames.indexOf(lab[1]) >= 0) {
          who = { name: lab[1], model: agentModel(lab[1]) };
          body = lab[2];
        }
        if (who) joinLine(log, el, who.name);
        var d = decorate(body);
        var final = isFinalHtml(body);
        // Finished turns collapse their tool telemetry (botmux: output is
        // opt-in); a live stream shows it. A manual toggle wins either way.
        var hidden = (e.id in chat.out) ? !chat.out[e.id] : final;
        var name = who ? who.name : 'agent';
        var idx = who ? agentIdx(who.name) : 0;
        var foot = '<div class="cardfoot">';
        if (d.tools > 0) {
          foot += '<button class="cfbtn" data-act="toggle" data-desired="' + (hidden ? '1' : '0') + '">' +
            (hidden ? '📖 Show output' : '📕 Hide output') + '</button>';
        }
        foot += '<button class="cfbtn" data-act="term" title="Copy the command that attaches a terminal to this session">⌨ Terminal</button>';
        if (!final) foot += '<button class="cfbtn danger" data-act="stop">■ Stop</button>';
        foot += '</div>';
        el.className = 'mrow bot a' + idx;
        el.innerHTML = '<span class="av a' + idx + '">' + esc(name.slice(0, 3).toUpperCase()) + '</span>' +
          '<div class="mcol"><div class="mname"><span class="who">' + esc(name) + '</span>' +
          '<span class="md">' + esc(who ? (who.model || '') : '') + (fmtTs(e.id) ? ' · ' + fmtTs(e.id) : '') + '</span></div>' +
          '<div class="bubble' + (hidden ? ' hideout' : '') + '">' + d.body + '</div>' + foot + '</div>';
        wireCard(el, e.id);
      }
    }
    if (!noScroll) log.scrollTop = log.scrollHeight;
  }

  // ---------- composer plumbing ----------
  function fillAgentSelect(sel) {
    if (!sel) return;
    sel.innerHTML = '';
    if (agentNames.length < 2) { sel.style.display = 'none'; return; }
    agentNames.forEach(function (n) {
      var o = document.createElement('option');
      o.value = n; o.textContent = n;
      sel.appendChild(o);
    });
  }
  function fillProjectSelect(sel) {
    if (!sel) return;
    sel.innerHTML = '';
    var prev = sel.dataset.value || '';
    (projects.projects || []).forEach(function (p) {
      var o = document.createElement('option');
      o.value = p.name; o.textContent = '▦ ' + p.name; o.title = p.path;
      if (projects.default && p.path === projects.default) o.selected = true;
      sel.appendChild(o);
    });
    (projects.manual || []).forEach(function (m) {
      var o = document.createElement('option');
      o.value = 'path:' + m.path; o.textContent = '▸ ' + m.name; o.title = m.path;
      sel.appendChild(o);
    });
    var browse = document.createElement('option');
    browse.value = '__browse'; browse.textContent = '⋯ Browse folder…';
    sel.appendChild(browse);
    if (prev) sel.value = prev;
    sel.style.display = 'block';
    if (!sel.dataset.wired) {
      sel.dataset.wired = '1';
      sel.addEventListener('change', function () {
        if (sel.value === '__browse') {
          sel.value = sel.dataset.value || sel.options[0].value;
          openPicker(sel);
        } else {
          sel.dataset.value = sel.value;
        }
      });
    }
    sel.dataset.value = sel.value;
  }
  /** A select value is either a discovered project name or "path:<granted path>". */
  function projPayload(value) {
    if (!value || value === '__browse') return {};
    if (value.indexOf('path:') === 0) return { projectPath: value.slice(5) };
    return { project: value };
  }
  function postMessage(thread, text, agent, projectValue) {
    var sel = $('cAgent'), proj = $('cProject');
    var pv = projectValue !== undefined
      ? projectValue
      : (proj && proj.style.display !== 'none' ? proj.value : undefined);
    var body = {
      thread: thread,
      text: text,
      name: ensureName(),
      agent: agent !== undefined ? agent : (sel && sel.style.display !== 'none' ? sel.value : undefined),
    };
    Object.assign(body, projPayload(pv));
    return fetch(api('/api/message'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  // ---------- folder picker modal ----------
  var fsTarget = null, fsCwd = null;
  function openPicker(sel) {
    fsTarget = sel;
    $('fsOverlay').classList.add('on');
    $('fsNative').style.display = (projects.caps && projects.caps.nativePicker) ? '' : 'none';
    fsLoad(null);
  }
  function closePicker() { $('fsOverlay').classList.remove('on'); fsTarget = null; }
  function fsLoad(path) {
    fetch(api('/api/fs' + (path ? '?path=' + encodeURIComponent(path) : '')))
      .then(function (r) { return r.json(); })
      .then(function (d) {
        fsCwd = d.path;
        $('fsPath').textContent = d.path || 'Choose a starting point';
        $('fsUp').disabled = !d.parent && !d.path;
        $('fsUp').onclick = function () { fsLoad(d.parent); };
        $('fsUse').disabled = !d.path;
        var list = $('fsList');
        list.innerHTML = '';
        d.dirs.forEach(function (dir) {
          var el = document.createElement('div');
          el.className = 'fs-dir' + (dir.isRepo ? ' repo' : '');
          el.innerHTML = '<span class="ic">' + (dir.isRepo ? '▦' : '▸') + '</span>' + esc(dir.name);
          el.addEventListener('click', function () { fsLoad(dir.path); });
          list.appendChild(el);
        });
        if (!d.dirs.length) list.innerHTML = '<div class="empty">No subfolders.</div>';
      });
  }
  function grantFolder(path) {
    return fetch(api('/api/workdir'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: path }),
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(t); });
      return r.json();
    }).then(function (g) {
      if (!projects.manual) projects.manual = [];
      if (!projects.manual.some(function (m) { return m.path === g.path; })) {
        projects.manual.push(g);
      }
      if (fsTarget) {
        fillProjectSelect(fsTarget);
        fsTarget.value = 'path:' + g.path;
        fsTarget.dataset.value = fsTarget.value;
        fsTarget.dispatchEvent(new Event('change'));
      }
      closePicker();
    }).catch(function (e) {
      $('fsPath').textContent = '✗ ' + e.message;
    });
  }
  $('fsCancel').addEventListener('click', closePicker);
  $('fsUse').addEventListener('click', function () { if (fsCwd) grantFolder(fsCwd); });
  $('fsNative').addEventListener('click', function () {
    $('fsPath').textContent = 'Finder dialog open — choose a folder there…';
    fetch(api('/api/pick-native'), { method: 'POST' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.path) grantFolder(d.path);
        else $('fsPath').textContent = fsCwd || 'Choose a starting point';
      });
  });
  $('fsOverlay').addEventListener('click', function (e) {
    if (e.target === $('fsOverlay')) closePicker();
  });

  function wireComposer() {
    var input = $('cText');
    var go = $('cGo');
    function send() {
      var text = input.value.trim();
      if (!text) return;
      input.value = '';
      postMessage(route.thread, text);
    }
    go.addEventListener('click', send);

    // @-mention autocomplete
    var mentionBox = $('mention');
    var mention = { open: false, items: [], index: 0, start: -1 };
    function closeMention() { mention.open = false; mentionBox.style.display = 'none'; }
    function renderMention() {
      mentionBox.innerHTML = '';
      mention.items.forEach(function (name, i) {
        var el = document.createElement('div');
        el.className = 'item' + (i === mention.index ? ' sel' : '');
        el.textContent = '@' + name;
        el.addEventListener('mousedown', function (e) { e.preventDefault(); acceptMention(i); });
        mentionBox.appendChild(el);
      });
      var hint = document.createElement('div');
      hint.className = 'hint';
      hint.textContent = 'Tab or Enter to complete';
      mentionBox.appendChild(hint);
      mentionBox.style.display = 'block';
    }
    function updateMention() {
      var pos = input.selectionStart;
      var before = input.value.slice(0, pos);
      var m = /(^|\\s)@([a-zA-Z0-9_-]*)$/.exec(before);
      if (!m || agentNames.length === 0) { closeMention(); return; }
      var q = m[2].toLowerCase();
      var items = agentNames.filter(function (n) { return n.toLowerCase().indexOf(q) === 0; });
      if (!items.length) { closeMention(); return; }
      mention.open = true;
      mention.items = items;
      mention.index = Math.min(mention.index, items.length - 1);
      mention.start = pos - m[2].length;
      renderMention();
    }
    function acceptMention(i) {
      var name = mention.items[i !== undefined ? i : mention.index];
      if (!name) return;
      var pos = input.selectionStart;
      input.value = input.value.slice(0, mention.start) + name + ' ' + input.value.slice(pos);
      var caret = mention.start + name.length + 1;
      input.setSelectionRange(caret, caret);
      closeMention();
      input.focus();
    }
    input.addEventListener('input', updateMention);
    input.addEventListener('blur', function () { setTimeout(closeMention, 150); });
    input.addEventListener('keydown', function (e) {
      if (mention.open) {
        if (e.key === 'ArrowDown') { e.preventDefault(); mention.index = (mention.index + 1) % mention.items.length; renderMention(); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); mention.index = (mention.index - 1 + mention.items.length) % mention.items.length; renderMention(); return; }
        if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); acceptMention(); return; }
        if (e.key === 'Escape') { closeMention(); return; }
      }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    });
  }

  // ---------- boot ----------
  route = parseHash();
  refreshOverview().then(function () {
    // agents/projects may still be in flight; render again shortly after.
    render();
    setTimeout(render, 400);
  });
})();
</script>
</body>
</html>`;
