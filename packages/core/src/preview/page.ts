// The preview's page: plain HTML, CSS and a script, served by preview/server.ts. It asks the server for the frame
// at the playhead as a JPEG; playing, it asks for the frame the clock has reached, so a composition that draws
// slower than its frame rate plays at its own speed with frames skipped, and the rate it really reaches is shown.
//
// Keys: space plays and pauses, the arrows step a frame (with shift, a second), Home and End go to either end.
export const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tenvideo preview</title>
<style>
  :root { color-scheme: light dark; --line: #8884; --dim: #888; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 13px/1.4 system-ui, sans-serif; display: flex; flex-direction: column; height: 100vh; }
  header, .controls { display: flex; gap: 12px; align-items: center; padding: 8px 12px; border-bottom: 1px solid var(--line); }
  header .file { font-weight: 600; }
  header .status { color: var(--dim); margin-left: auto; }
  select, input, button { font: inherit; }
  main { flex: 1; display: flex; min-height: 0; }
  .stage { flex: 1; display: flex; flex-direction: column; min-width: 0; }
  .view { flex: 1; display: flex; align-items: center; justify-content: center; min-height: 0; padding: 12px; background: #8881; }
  .view img { width: 100%; height: 100%; object-fit: contain; }
  .controls { border-bottom: 0; border-top: 1px solid var(--line); }
  .controls button { width: 64px; }
  .controls .time { font-variant-numeric: tabular-nums; min-width: 190px; }
  .controls .rate { font-variant-numeric: tabular-nums; color: var(--dim); margin-left: auto; }
  .timeline { width: 100%; margin: 0; padding: 0 12px 10px; }
  .timeline input { width: 100%; }
  aside { width: 320px; border-left: 1px solid var(--line); overflow: auto; padding: 8px 12px; }
  aside h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--dim); margin: 12px 0 6px; font-weight: 600; }
  aside pre { margin: 0; font: 12px/1.5 ui-monospace, monospace; white-space: pre; overflow-x: auto; }
  .fields label { display: block; margin-bottom: 6px; }
  .fields label span { display: block; color: var(--dim); font-size: 12px; }
  .fields input { width: 100%; }
  .error { white-space: pre-wrap; color: #c33; font: 12px/1.5 ui-monospace, monospace; padding: 8px 12px; border-bottom: 1px solid var(--line); }
  .error:empty { display: none; }
</style>
</head>
<body>
<header>
  <span class="file" id="file"></span>
  <label>Composition <select id="comp"></select></label>
  <label>Scale <select id="scale"><option value="0.25">¼</option><option value="0.5" selected>½</option><option value="1">1</option></select></label>
  <span class="status" id="status"></span>
</header>
<div class="error" id="error"></div>
<main>
  <div class="stage">
    <div class="view"><img id="frame" alt=""></div>
    <div class="controls">
      <button id="play">Play</button>
      <span class="time" id="time"></span>
      <span class="rate" id="rate"></span>
    </div>
    <div class="timeline"><input id="scrub" type="range" min="0" max="0" value="0" step="1" aria-label="Playhead"></div>
  </div>
  <aside>
    <div id="options" hidden>
      <h2>Options</h2>
      <form class="fields" id="fields"></form>
    </div>
    <h2>Layers</h2>
    <pre id="tree"></pre>
  </aside>
</main>
<script>
const $ = id => document.getElementById(id);
let state, version = -1, current, frame = 0, playing = false, clock = 0, startFrame = 0;
let inFlight = 0, wanted = -1, asked = -1, shown = -1, shownAt = [], url;

const pad = n => String(n).padStart(String(current ? current.frames - 1 : 0).length, ' ');
function showTime() {
  if (!current) { $('time').textContent = ''; return; }
  $('time').textContent = (frame / current.fps).toFixed(2) + ' / ' + current.duration.toFixed(2) + ' s   frame ' + pad(frame) + ' / ' + (current.frames - 1);
  $('scrub').value = frame;
}
function showRate() {
  const now = performance.now();
  shownAt = shownAt.filter(t => now - t < 1000);
  $('rate').textContent = playing && current ? shownAt.length + ' fps of ' + current.fps : '';
}

// the frame wanted now: asked for when there is room (two requests at most), and shown if it is still the latest
function request(n) {
  wanted = n;
  if (inFlight >= 2 || n === asked || !current || state.status !== 'ready') return;
  asked = n;
  inFlight++;
  const scale = $('scale').value;
  fetch('/frame?n=' + n + '&scale=' + scale + '&q=' + (playing ? 70 : 90) + '&v=' + version)
    .then(reply => reply.ok ? reply.blob() : reply.json().then(body => { throw new Error(body.error); }))
    .then(blob => {
      if (n !== frame && !playing) return;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      $('frame').src = url;
      shown = n;
      shownAt.push(performance.now());
    })
    .catch(error => { $('error').textContent = error.message; })
    .finally(() => { inFlight--; if (wanted !== asked) request(wanted); });
}

function seek(n) {
  if (!current) return;
  frame = Math.max(0, Math.min(current.frames - 1, n));
  showTime();
  request(frame);
}

function tick() {
  if (!playing || !current) return;
  // (the clock decides the frame: frames that cannot be drawn in time are skipped, not slowed down)
  const n = startFrame + Math.floor(((performance.now() - clock) / 1000) * current.fps);
  frame = n % current.frames;
  showTime();
  request(frame);
  showRate();
  requestAnimationFrame(tick);
}
function play(on) {
  playing = on;
  $('play').textContent = on ? 'Pause' : 'Play';
  if (on) { clock = performance.now(); startFrame = frame; shownAt = []; requestAnimationFrame(tick); }
  else { showRate(); request(frame); }
}

function fill(fields, options, entry) {
  const form = $('fields');
  form.textContent = '';
  $('options').hidden = !entry || !entry.fn;
  if (!entry || !entry.fn) return;
  const given = options || {};
  const names = entry.fields.map(field => field.name);
  for (const key of Object.keys(given)) if (!names.includes(key)) names.push(key);
  for (const name of names) {
    const field = entry.fields.find(one => one.name === name) || { name };
    const label = document.createElement('label');
    const caption = document.createElement('span');
    caption.textContent = name;
    const input = document.createElement('input');
    input.name = name;
    const value = given[name];
    input.value = value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);
    input.placeholder = field.value !== undefined ? field.value : field.code || '';
    label.append(caption, input);
    form.append(label);
  }
  const more = document.createElement('label');
  more.innerHTML = '<span>more, as name=value</span>';
  const extra = document.createElement('input');
  extra.name = '=';
  more.append(extra);
  form.append(more);
  const apply = document.createElement('button');
  apply.textContent = 'Apply';
  form.append(apply);
}

function select(comp, set) {
  $('status').textContent = 'loading…';
  fetch('/select', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ comp, set }) }).then(load);
}
$('fields').addEventListener('submit', event => {
  event.preventDefault();
  const set = [];
  for (const input of event.target.querySelectorAll('input')) {
    if (!input.value.trim()) continue;
    if (input.name === '=') set.push(...input.value.split(/\\s*;\\s*/).filter(Boolean));
    else set.push(input.name + '=' + input.value);
  }
  select(state.comp, set);
});
$('comp').addEventListener('change', () => select($('comp').value, []));
$('scale').addEventListener('change', () => { asked = -1; request(frame); });
$('play').addEventListener('click', () => play(!playing));
$('scrub').addEventListener('input', () => { if (playing) play(false); seek(Number($('scrub').value)); });
document.addEventListener('keydown', event => {
  if (event.target.closest('input, select, textarea')) return;
  const step = event.shiftKey && current ? current.fps : 1;
  if (event.key === ' ') { event.preventDefault(); play(!playing); }
  else if (event.key === 'ArrowRight') { play(false); seek(frame + step); }
  else if (event.key === 'ArrowLeft') { play(false); seek(frame - step); }
  else if (event.key === 'Home') { play(false); seek(0); }
  else if (event.key === 'End' && current) { play(false); seek(current.frames - 1); }
});

async function load() {
  state = await (await fetch('/state')).json();
  version = state.version;
  $('file').textContent = state.file.split(/[\\\\/]/).pop();
  $('status').textContent = state.status === 'ready' ? '' : state.status === 'loading' ? 'loading…' : 'error';
  $('error').textContent = state.status === 'error' ? state.error : '';
  if (!state.state) return;
  const list = state.state.compositions;
  current = state.status === 'ready' ? state.state.current : current;
  const comp = $('comp');
  comp.textContent = '';
  const names = list.map(entry => entry.name);
  if (!names.includes(state.comp)) names.unshift(state.comp);
  for (const name of names) {
    const entry = list.find(one => one.name === name);
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name + (entry ? '  ' + entry.width + '×' + entry.height + ', ' + entry.fps + ' fps' + (entry.title ? '  (' + entry.title + ')' : '') : '');
    comp.append(option);
  }
  comp.value = state.comp;
  if (!current) return;
  document.title = (current.title || state.comp) + ' · Tenvideo preview';
  $('scrub').max = current.frames - 1;
  if ([...$('scale').options].some(option => Number(option.value) === current.scale)) $('scale').value = String(current.scale);
  $('tree').textContent = (current.title || state.comp) + '  ' + current.width + '×' + current.height + ' px, ' + current.fps + ' fps, ' + current.duration.toFixed(2) + ' s' + (current.sound ? ', with sound (not played here)' : '') + '\\n' + current.tree.join('\\n');
  fill(null, current.options, list.find(one => one.name === state.comp));
  asked = -1;
  seek(Math.min(frame, current.frames - 1));
}

// (the server says when the module has been loaded again: the page follows)
const events = new EventSource('/events');
events.addEventListener('state', event => { const next = JSON.parse(event.data); if (next.version !== version || next.status !== (state && state.status)) load(); });
load();
</script>
</body>
</html>
`;
