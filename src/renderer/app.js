import { encodeVideo, bitmapFromBytes } from './encode.js';

const P = window.TWPlan;
const $ = id => document.getElementById(id);
const tw = window.tw;

const state = { start: null, end: null, busy: false, lastResult: null, status: null, piece: { index: 0, count: 1 } };
const fileUrl = p => 'file:///' + p.replace(/\\/g, '/').replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:');

// ---------- tabs ----------
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
function showTab(name) {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
  if (name === 'setup') refreshStatus();
  if (name === 'history') renderHistory();
}

// ---------- image slots ----------
async function setImage(which, p) {
  try {
    const info = await tw.imageInfo(p);
    state[which] = info;
    const box = $(which === 'start' ? 'dropStart' : 'dropEnd');
    $(which === 'start' ? 'startThumb' : 'endThumb').src = info.thumb;
    box.classList.add('has');
    box.title = `${info.name} · ${info.width}×${info.height}`;
    updateLabels();
  } catch (e) { showError(e.message); }
}
function clearImage(which) {
  state[which] = null;
  const box = $(which === 'start' ? 'dropStart' : 'dropEnd');
  box.classList.remove('has');
  $(which === 'start' ? 'startThumb' : 'endThumb').removeAttribute('src');
  updateLabels();
}
for (const [which, id] of [['start', 'dropStart'], ['end', 'dropEnd']]) {
  const box = $(id);
  box.addEventListener('click', async e => {
    if (e.target.classList.contains('clear')) return;
    const p = await tw.pickImage(); if (p) setImage(which, p);
  });
  box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('over'); });
  box.addEventListener('dragleave', () => box.classList.remove('over'));
  box.addEventListener('drop', e => {
    e.preventDefault(); box.classList.remove('over');
    const f = e.dataTransfer.files[0];
    if (f) setImage(which, tw.pathForFile(f));
  });
}
$('clearStart').addEventListener('click', () => clearImage('start'));
$('clearEnd').addEventListener('click', () => clearImage('end'));
$('swap').addEventListener('click', async () => {
  const s = state.start?.path, e = state.end?.path;
  clearImage('start'); clearImage('end');
  if (e) await setImage('start', e);
  if (s) await setImage('end', s);
});

// ---------- form ----------
const FIELDS = ['animation', 'onTwos', 'lowMem', 'prompt', 'seconds', 'quality', 'tier', 'shape', 'fps', 'longMode', 'seed', 'steps', 'cfg', 'shift', 'decoder',
  'device', 'maxVram', 'maxPiece', 'offload', 'textOnCpu', 'vaeTiling', 'flashAttn', 'keepPieces', 'negative', 'extraArgs'];
function saveForm() {
  const data = {};
  for (const f of FIELDS) { const el = $(f); data[f] = el.type === 'checkbox' ? el.checked : el.value; }
  data.formVersion = 4;
  localStorage.setItem('tw-form', JSON.stringify(data));
}
function loadForm() {
  $('negative').value = P.DEFAULT_NEGATIVE;
  try {
    const data = JSON.parse(localStorage.getItem('tw-form') || '{}');
    // Older versions only had the 5B model. Start on 14B, with settings that suit it.
    const old = data.formVersion !== 4;
    if (old) for (const f of ['quality', 'tier', 'seconds', 'fps', 'steps', 'cfg', 'shift', 'maxPiece']) delete data[f];
    for (const f of FIELDS) if (f in data) { const el = $(f); if (el.type === 'checkbox') el.checked = data[f]; else el.value = data[f]; }
    if (old) applyQuality();
  } catch (_) {}
  $('secondsNum').value = $('seconds').value;
}
const is14 = () => $('quality').value === 'fourteen';
function applyQuality() {
  const q = P.QUALITY[$('quality').value];
  // 14B was made at 16 fps and copes with small sizes. The 5B model needs 720p.
  if (is14()) { $('fps').value = 16; if ($('tier').value === '720p') $('tier').value = 'draft'; }
  else if ($('tier').value === 'draft') $('tier').value = '720p';
  $('steps').value = q.steps; $('cfg').value = q.cfg; $('shift').value = q.shift;
}
$('quality').addEventListener('change', () => { applyQuality(); updateLabels(); saveForm(); });
$('seconds').addEventListener('input', () => { $('secondsNum').value = $('seconds').value; updateLabels(); });
$('secondsNum').addEventListener('change', () => {
  const v = Math.min(15, Math.max(0.5, Number($('secondsNum').value) || 5));
  $('secondsNum').value = v; $('seconds').value = v; updateLabels(); saveForm();
});
$('prompt').addEventListener('input', updateLabels);
$('dice').addEventListener('click', () => { $('seed').value = -1; saveForm(); });
document.querySelectorAll('#tab-make input, #tab-make select, #tab-make textarea').forEach(el => el.addEventListener('change', () => { updateLabels(); saveForm(); }));

function currentSize() {
  return P.pickSize($('tier').value, $('shape').value, state.start?.width, state.start?.height, is14() ? 16 : 32);
}
function updateLabels() {
  // Low-memory mode sets these two itself.
  for (const id of ['offload', 'flashAttn']) $(id).disabled = $('lowMem').checked;
  $('endHint').textContent = is14() ? '(this model aims at your last drawing)'
    : "(optional. The 5B model wasn't built for end images, so leave it empty if the ending ghosts)";
  const fps = Number($('fps').value);
  const frames = P.framesFor($('seconds').value, fps);
  const secs = P.secondsFor(frames, fps);
  $('secLabel').textContent = `${secs.toFixed(2).replace(/0$/, '')} s`;
  const { timing, beats, pieces } = P.planClip({ prompt: $('prompt').value, seconds: $('seconds').value, fps, longMode: $('longMode').value, maxPieceFrames: Number($('maxPiece').value), endImage: !!state.end, quality: $('quality').value });
  renderTimings(timing, beats, pieces, fps, secs);
  const size = currentSize();
  $('frameLabel').textContent = `${frames} frames · ` + (size.outWidth === size.width && size.outHeight === size.height ? `${size.width}×${size.height}` : `drawn at ${size.width}×${size.height}, saved at ${size.outWidth}×${size.outHeight}`) + (pieces.length > 1 ? ` · ${pieces.length} pieces` : '');
  // What gets cut off, if anything: a fixed shape, or an end image with other proportions.
  const target = size.shape === 'match' ? state.start : size;
  const lost = img => { if (!img || !target) return 0; const c = P.coverCrop(img.width, img.height, target.width, target.height, 0.02); return Math.round(100 * (1 - (c.width * c.height) / (img.width * img.height))); };
  const cut = [['start', lost(state.start)], ['end', lost(state.end)]].filter(([, n]) => n > 2);
  $('shapeNote').hidden = !cut.length;
  $('shapeNote').textContent = cut.map(([which, n]) => `${n}% of your ${which} image gets cut off at the edges to fit.`).join(' ')
    + (size.shape === 'match' ? ' It has a different shape than your start image. Save both at the same size for a clean match.' : ' Set Shape to Match start image to keep all of it.');
  $('pieceNote').hidden = pieces.length < 2;
  $('pieceNote').textContent = `This will be ${pieces.length} clips joined up. Each one starts from the last frame of the one before, so the picture gets rougher as it goes. For clean art, make short clips with your own drawing at each end.`
    + (timing ? '' : ' Every one of them gets your whole prompt, so the movement may start over in each. Shorter clips follow the words best.');
  $('go').disabled = state.busy || !state.start;
  $('preview').disabled = state.busy || !state.start;
  renderEstimate(frames, pieces, size);
}

const ROOM = 0.9; // seconds. A second is enough to jump, land and reach the end drawing

// Shows which movement lands in which part of the clip, so a misread timing is
// visible before an hour of rendering and not after it.
function renderTimings(timing, beats, pieces, fps, secs) {
  $('timingBox').hidden = !timing;
  $('timingHint').hidden = !!timing;
  const lands = state.end && is14();
  $('sayEnd').hidden = !(lands && $('prompt').value.trim());
  if (!timing) return;
  $('timingHead').textContent = timing.spread ? 'NO TIMES GIVEN, SO I SPREAD YOUR MOVEMENTS OUT EVENLY' : 'HOW I READ YOUR TIMINGS';
  const n = f => String(+(f / fps).toFixed(2));
  const line = (when, what) => {
    const row = document.createElement('div'); row.className = 'timing-row';
    const b = document.createElement('b'); b.textContent = when;
    const t = document.createElement('span'); t.textContent = what;
    row.append(b, t); return row;
  };
  $('timingRows').replaceChildren(...beats.map(b => {
    const parts = pieces.filter(p => p.from < b.to && p.to > b.from).length;
    const again = parts > 1 && b.text !== P.HOLD && b.text !== P.LAND;
    return line(`${n(b.from)}\u2013${n(b.to)} s`, b.text + (again ? ` (Too long for one part, so it may happen ${parts === 2 ? 'twice' : parts + ' times'}.)` : ''));
  }));
  if (lands) $('timingRows').lastChild.classList.add('lands');
  if (timing.always) $('timingRows').append(line('all along', timing.always));
  const written = timing.beats[timing.beats.length - 1];
  const end = Math.max(...timing.beats.map(b => b.to === null ? b.from + 1 : b.to));
  const final = beats[beats.length - 1];
  const room = (final.to - final.from) / fps;
  let note = '', want = 0;
  if (end > secs + 0.2) {
    want = end;
    note = `Your timings run to ${+end.toFixed(2)} s, but the clip is only ${+secs.toFixed(2)} s long.`;
  } else if (lands && final.text !== P.LAND && room < ROOM) {
    want = secs + 1 - room;
    note = `The last movement has only ${+room.toFixed(2)} s, and it has to finish on your end image too. Give it a second or more.`;
  } else if (!lands && written.to !== null && end < secs - 0.2) {
    want = end;
    note = `Nothing is written after ${+end.toFixed(2)} s, so everything holds still there.`;
  }
  if (timing.spread && !note) note = 'Want another split? Write the times in, like 0-2s: she waves. 2-4s: she jumps.';
  want = Math.min(P.MAX_SECONDS, Math.ceil(want * 4) / 4);
  $('timingNote').textContent = note;
  $('timingFit').hidden = !want || want === secs;
  $('timingFit').textContent = `Make it ${want} s`;
  $('timingFit').onclick = () => { $('seconds').value = want; $('secondsNum').value = want; updateLabels(); saveForm(); };
}

// A rough time guess. After the first real clip it uses this computer's own speed.
function renderEstimate(frames, pieces, size) {
  const steps = Number($('steps').value) || 4;
  const last = state.status?.lastSpeed;
  let text = '';
  // Only a clip from the same model says anything about this one's speed.
  if (last && last.seconds > 0 && (last.quality === 'fourteen') === is14()) {
    const [lw, lh] = last.size.split('x').map(Number);
    const work = (f, w, h, s) => s * (f * w * h) * (1 + (f * w * h) / 4e7); // attention grows faster than size
    const per = last.seconds / work(last.frames, lw, lh, last.steps);
    const pieceWork = pieces.reduce((n, p) => n + work(p.frames, size.width, size.height, steps), 0);
    const guess = Math.round(per * pieceWork / 60);
    text = `Rough guess from your last clip: about ${guess < 1 ? 'a minute' : guess + ' minutes'}.`;
  } else {
    text = is14()
      ? 'First clip on this computer, so there is no time guess yet. Start with 1 second at Draft 288p. Doubling the length or the size more than doubles the wait.'
      : 'First clip: built-in graphics like the Vivobook\'s Vega 7 or the Steam Deck are slow at this. A 2-second clip at 720p with Turbo can take tens of minutes, and Standard much longer. A 1-second, 720p Turbo test is a good first run.';
  }
  if (!state.start) text = 'Pick a start image to begin.';
  const need = stillNeeded();
  if (need.length) text = `Setup isn't finished. Still needed: ${need.join(', ')}.`;
  $('estimate').textContent = text;
}

// ---------- making a clip ----------
function buildRequest() {
  const size = currentSize();
  let seed = Number($('seed').value);
  if (!Number.isFinite(seed) || seed < 0) seed = Math.floor(Math.random() * 2147483000);
  return {
    startImage: state.start.path, endImage: state.end ? state.end.path : null,
    prompt: $('prompt').value.trim(), negative: $('negative').value.trim(),
    seconds: Number($('seconds').value), fps: Number($('fps').value), width: size.width, height: size.height, outWidth: size.outWidth, outHeight: size.outHeight, tier: $('tier').value, shape: $('shape').value,
    quality: $('quality').value, steps: Number($('steps').value), cfg: Number($('cfg').value), shift: $('shift').value.trim(),
    sampler: 'euler', seed, longMode: $('longMode').value, maxPieceFrames: Number($('maxPiece').value),
    decoder: $('decoder').value, device: $('device').value, maxVram: $('maxVram').value ? Number($('maxVram').value) : 0,
    offload: $('offload').checked, textOnCpu: $('textOnCpu').checked, vaeTiling: $('vaeTiling').checked,
    animation: $('animation').checked, onTwos: $('onTwos').checked, lowMem: $('lowMem').checked, flashAttn: $('flashAttn').checked, keepPieces: $('keepPieces').checked, extraArgs: $('extraArgs').value
  };
}

function setBusy(b) {
  state.busy = b;
  $('stop').hidden = !b; $('go').hidden = b; $('preview').hidden = b;
  $('progressBox').hidden = !b;
  updateLabels();
}
function showError(msg, toSetup) {
  const e = $('errorBox');
  // Drop Electron's wrapper text if an error ever comes through raw.
  e.textContent = String(msg || '').replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '');
  if (toSetup) {
    const b = document.createElement('button');
    b.className = 'ghost to-setup'; b.textContent = 'Open Setup';
    b.onclick = () => { showError(''); showTab('setup'); };
    e.append(document.createElement('br'), b);
  }
  e.hidden = !msg;
}
// The files a clip needs that aren't there yet, by short name.
function stillNeeded() {
  const s = state.status;
  if (!s) return [];
  const model = $('quality').value === 'standard' ? 'standard' : 'turbo';
  const names = is14()
    ? { high14: '14B part 1', low14: '14B part 2', textEncoder: 'the text reader', vae21: 'the Wan 2.1 VAE' }
    : { [model]: 'the Wan model', textEncoder: 'the text reader', vae: 'the Wan 2.2 VAE' };
  if ($('decoder').value === 'tiny') names[is14() ? 'tae21' : 'tae'] = 'the tiny decoder';
  return Object.keys(names).filter(k => !s.slots[k].ok).map(k => names[k]);
}
function setProgress(frac, phase) {
  $('barFill').style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  if (phase) $('phase').textContent = phase;
}
let started = 0;
function fmt(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

tw.onJob(({ type, data }) => {
  if (type === 'log') {
    const pre = $('log');
    pre.textContent = (pre.textContent + data).slice(-30000);
    pre.scrollTop = pre.scrollHeight;
  } else if (type === 'plan') {
    state.piece = { index: 0, count: data.pieces.length };
  } else if (type === 'piece') {
    state.piece = { index: data.index, count: data.count };
    $('pieceLabel').textContent = (data.count > 1 ? `Piece ${data.index + 1} of ${data.count} (${data.frames} frames)` : `${data.frames} frames`) + (data.text ? `: ${data.text}` : '');
    setProgress(data.index / data.count);
  } else if (type === 'phase') {
    $('phase').textContent = data.phase;
  } else if (type === 'step') {
    const { index, count } = state.piece;
    const within = data.total ? data.step / data.total : 0;
    setProgress((index + within * 0.85) / count, 'Making frames');
    $('stepLabel').textContent = `Step ${data.step} of ${data.total} · ${data.secPerStep.toFixed(1)} s per step`;
    const left = (data.total - data.step) * data.secPerStep + (count - index - 1) * data.total * data.secPerStep;
    $('eta').textContent = `about ${fmt(left)} left in sampling`;
  }
});
setInterval(() => { if (state.busy && started) $('phase').title = `Running for ${fmt((Date.now() - started) / 1000)}`; }, 1000);

$('go').addEventListener('click', async () => {
  if (!state.start) return;
  showError(''); $('resultBox').hidden = true; $('log').textContent = ''; $('eta').textContent = ''; $('stepLabel').textContent = ''; $('pieceLabel').textContent = '';
  const req = buildRequest();
  setBusy(true); started = Date.now(); setProgress(0, 'Starting');
  try {
    const r = await tw.start(req);
    if (!r.ok) {
      if (r.cancelled) showError('Stopped.');
      else if (r.setup) showError(r.error, true);
      else showError(friendlyError(r));
      return;
    }
    setProgress(0.9, 'Making the video file');
    const video = await framesToVideo(r.frames, req.outWidth, req.outHeight, req.fps, r.jobDir, req.onTwos);
    setProgress(1, 'Done');
    state.lastResult = { ...r, video };
    showResult(r, video, req);
  } catch (e) {
    showError(e.message || String(e));
  } finally {
    setBusy(false);
  }
});
$('stop').addEventListener('click', () => tw.cancel());

function friendlyError(r) {
  let msg = r.error || 'Something went wrong.';
  if (r.memory) msg = P.memoryMessage(r.stage, $('lowMem').checked, is14()) + '\n\n' + msg;
  if (r.tail) msg += '\n\nLast lines from the engine:\n' + r.tail;
  if (r.jobDir) msg += `\n\nFull log: ${r.jobDir}`;
  return msg;
}

async function framesToVideo(frames, width, height, fps, dir, onTwos) {
  const out = await encodeVideo({
    count: frames.length, width, height, fps,
    getFrame: async i => bitmapFromBytes(await tw.readFile(frames[P.shownFrame(i, onTwos)])),
    onProgress: (i, n) => setProgress(0.9 + 0.1 * (i / n), `Making the video file (${i}/${n})`)
  });
  const sep = dir.includes('\\') ? '\\' : '/';
  return tw.writeFile(`${dir}${sep}clip.${out.ext}`, out.bytes);
}

function play(path) {
  const v = $('player');
  v.src = fileUrl(path) + '?t=' + Date.now();
  $('player').parentElement.classList.add('playing');
  v.play().catch(() => {});
}

function showResult(r, video, req) {
  play(video);
  const info = r.info;
  $('resultText').innerHTML = '';
  const t = document.createElement('div');
  t.textContent = `Done in ${fmt(info.renderSeconds)}. ${info.framesMade} frames, ${info.seconds.toFixed(2)} s at ${info.fps} fps, ${info.outWidth}×${info.outHeight}, seed ${info.seed}. The PNG frames and settings are saved next to the video.`;
  $('resultText').appendChild(t);
  $('resultBox').hidden = false;
  $('openFolder').onclick = () => tw.show(video);
  $('saveAs').onclick = () => tw.saveAs(video);
  $('useLast').hidden = !r.frames?.length;
  $('useLast').onclick = async () => {
    await setImage('start', r.frames[r.frames.length - 1]);
    clearImage('end');
    showTab('make');
  };
  tw.status().then(s => { state.status = s; updateLabels(); });
}

// Quick preview: a plain cross-fade with the same timing. No AI, takes seconds.
$('preview').addEventListener('click', async () => {
  if (!state.start) return;
  showError('');
  const req = buildRequest();
  setBusy(true); setProgress(0, 'Making a quick preview');
  try {
    const { start, end } = await tw.previewPrep(req);
    const a = await bitmapFromBytes(await tw.readFile(start));
    const b = end ? await bitmapFromBytes(await tw.readFile(end)) : null;
    const frames = P.framesFor(req.seconds, req.fps);
    const c = new OffscreenCanvas(req.width, req.height);
    const ctx = c.getContext('2d');
    const out = await encodeVideo({
      count: frames, width: req.outWidth, height: req.outHeight, fps: req.fps,
      getFrame: async i => {
        const t = i / (frames - 1);
        const ease = t * t * (3 - 2 * t);
        ctx.globalAlpha = 1; ctx.drawImage(a, 0, 0);
        if (b) { ctx.globalAlpha = ease; ctx.drawImage(b, 0, 0); }
        else { const z = 1 + 0.08 * ease; ctx.globalAlpha = 1; ctx.drawImage(a, (req.width - req.width * z) / 2, (req.height - req.height * z) / 2, req.width * z, req.height * z); }
        ctx.globalAlpha = 1;
        return c;
      },
      onProgress: (i, n) => setProgress(i / n, `Making a quick preview (${i}/${n})`)
    });
    const target = await tw.previewOutputPath(`preview-${Date.now()}.${out.ext}`);
    const saved = await tw.writeFile(target, out.bytes);
    play(saved);
    $('resultText').textContent = `Quick preview: a plain cross-fade, ${frames} frames at ${req.fps} fps. This only checks the timing; the real clip comes from Make the clip.`;
    $('resultBox').hidden = false;
    $('openFolder').onclick = () => tw.show(saved);
    $('saveAs').onclick = () => tw.saveAs(saved);
    $('useLast').hidden = true;
  } catch (e) { showError(e.message || String(e)); }
  finally { setBusy(false); }
});

// ---------- setup ----------
const SLOT_ORDER = ['high14', 'low14', 'vae21', 'tae21', 'textEncoder', 'turbo', 'standard', 'vae', 'tae'];
const REQUIRED_NOTE = { high14: 'Needed for 14B', low14: 'Needed for 14B', vae21: 'Needed for 14B', tae21: 'Needed for 14B with the Tiny decoder', textEncoder: 'Needed for every model', turbo: 'Only for 5B Turbo', standard: 'Only for 5B Standard', vae: 'Only for 5B', tae: 'Only for 5B with the Tiny decoder' };
const isReady = s => s.engine.ok && s.slots.textEncoder.ok &&
  ((s.slots.high14.ok && s.slots.low14.ok && s.slots.vae21.ok) || (s.slots.vae.ok && (s.slots.turbo.ok || s.slots.standard.ok)));
const gb = b => (b / 1073741824).toFixed(2) + ' GB';

async function refreshStatus() {
  const s = await tw.status();
  state.status = s;
  renderSetup(s);
}

function renderSetup(s) {
  state.status = s;
  $('quant').value = s.quant; $('quant14').value = s.quant14; $('teQuant').value = s.teQuant;
  $('modelsDir').textContent = s.modelsDir; $('outputDir').textContent = s.outputDir;
  const eng = $('slot-engine');
  eng.innerHTML = '';
  eng.append(slotRow({
    ok: s.engine.ok, name: 'stable-diffusion.cpp (Vulkan)',
    sub: (s.engine.bundled ? 'Comes with Wanwave: ' : 'Your own copy: ') + s.engine.path,
    buttons: [['Use a different sd-cli', () => tw.pickFile('engine').then(renderSetup)], ...(s.engine.bundled ? [] : [['Use the built-in one', () => tw.forget('engine').then(renderSetup)]])]
  }));
  const box = $('slots');
  box.innerHTML = '';
  for (const key of SLOT_ORDER) {
    const sl = s.slots[key];
    const size = s.sizes[key];
    const est = typeof size === 'number' ? size : size[key === 'textEncoder' ? s.teQuant : key.endsWith('14') ? s.quant14 : s.quant];
    const d = sl.dl;
    let sub = sl.ok ? `${sl.path} · ${gb(sl.size)}` : `${REQUIRED_NOTE[key]} · about ${est} GB · ${sl.license}`;
    const wrong = sl.wrongSize;
    if (wrong) sub = `Still using ${sl.actual}. You chose ${sl.want}, which isn't downloaded yet (${est} GB).`;
    let buttons = wrong
      ? [[`Download ${sl.want}`, () => startDownload(key)], ['Use a different file', () => tw.pickFile(key).then(renderSetup)]]
      : sl.ok
      ? [['Use a different file', () => tw.pickFile(key).then(renderSetup)], ['Forget', () => tw.forget(key).then(renderSetup)]]
      : [['Download', () => startDownload(key)], ['I already have it', () => tw.pickFile(key).then(renderSetup)]];
    // A download in progress or a failure has to survive the list being redrawn.
    if (d && d.active) {
      sub = progressText(d);
      buttons = [['Pause', () => tw.cancelDownload(key)]];
    } else if ((!sl.ok || wrong) && d && d.error) {
      sub = d.error;
      buttons[0][0] = d.paused ? 'Resume' : 'Try again';
    } else if ((!sl.ok || wrong) && sl.partial) {
      sub = (wrong ? `Still using ${sl.actual}. ` : '') + `Partly downloaded (${gb(sl.partial)}). Press Resume to carry on.`;
      buttons[0][0] = 'Resume';
    }
    const row = slotRow({ key, ok: sl.ok, name: sl.label, sub, buttons });
    if (d && d.active) showBar(row, d);
    else if ((!sl.ok || wrong) && d && d.error && !d.paused) row.querySelector('.path').classList.add('err');
    if (wrong) { row.classList.add('wrong'); row.querySelector('.ok').textContent = '!'; }
    box.append(row);
  }
  // Say on the Make tab which size is really loaded.
  for (const [value, key] of [['fourteen', 'low14'], ['turbo', 'turbo'], ['standard', 'standard']]) {
    const opt = $('quality').querySelector(`option[value="${value}"]`);
    opt.dataset.name = opt.dataset.name || opt.textContent;
    opt.textContent = opt.dataset.name + (s.slots[key].actual ? ` · ${s.slots[key].actual}` : '');
  }
  $('setupDot').classList.toggle('ok', isReady(s));
  updateLabels();
}

function progressText(d) {
  if (!d.got && !d.total) return 'Finding the file';
  return d.total ? `Downloading: ${gb(d.got)} of ${gb(d.total)} (${Math.floor(100 * d.got / d.total)}%)` : `Downloading: ${gb(d.got)}`;
}
function showBar(row, d) {
  const bar = row.querySelector('.bar');
  bar.hidden = false;
  bar.firstChild.style.width = `${d.total ? (100 * d.got) / d.total : 0}%`;
}

function slotRow({ key, ok, name, sub, buttons }) {
  const row = document.createElement('div');
  row.className = 'slot';
  if (key) row.id = 'slot-' + key;
  const icon = document.createElement('div');
  icon.className = ok ? 'ok' : 'no'; icon.textContent = ok ? '✔' : '●';
  const mid = document.createElement('div');
  const n = document.createElement('div'); n.className = 'name'; n.textContent = name;
  const p = document.createElement('div'); p.className = 'path'; p.textContent = sub;
  const bar = document.createElement('div'); bar.className = 'bar'; bar.hidden = true; bar.append(document.createElement('div'));
  mid.append(n, p, bar);
  const btns = document.createElement('div'); btns.className = 'btns';
  for (const [label, fn] of buttons) { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; btns.append(b); }
  row.append(icon, mid, btns);
  return row;
}

function startDownload(key) {
  state.status.slots[key].dl = { active: true, got: 0, total: 0 };
  renderSetup(state.status);
  tw.download(key).then(renderSetup);
}
tw.onDownload(d => {
  // The finished and failed cases are redrawn when tw.download() answers.
  if (d.done || d.error || !state.status) return;
  const sl = state.status.slots[d.key];
  const starting = !sl.dl || !sl.dl.active;
  sl.dl = { active: true, got: d.got, total: d.total };
  const row = $('slot-' + d.key);
  if (starting) return renderSetup(state.status);
  if (!row) return;
  row.querySelector('.path').textContent = progressText(sl.dl);
  showBar(row, sl.dl);
});
$('quant').addEventListener('change', () => tw.setSettings({ quant: $('quant').value }).then(renderSetup));
$('quant14').addEventListener('change', () => tw.setSettings({ quant14: $('quant14').value }).then(renderSetup));
$('teQuant').addEventListener('change', () => tw.setSettings({ teQuant: $('teQuant').value }).then(renderSetup));
document.querySelectorAll('[data-folder]').forEach(b => b.addEventListener('click', () => tw.pickFolder(b.dataset.folder).then(renderSetup)));
$('checkEngine').addEventListener('click', async () => {
  const out = $('engineOut');
  out.hidden = false; out.textContent = 'Asking the engine…';
  const r = await tw.checkEngine();
  out.textContent = (r.ok ? '' : 'The engine could not start.\n') + r.text +
    (r.ok && !/vulkan/i.test(r.text) ? '\n\nNo Vulkan device listed, so it would run on the processor only. Updating the graphics driver usually fixes this.' : '');
});

// ---------- history ----------
async function renderHistory() {
  const list = await tw.history();
  const box = $('historyList');
  box.innerHTML = '';
  if (!list.length) { box.innerHTML = '<div class="empty">No clips yet.</div>'; return; }
  for (const item of list) {
    const card = document.createElement('div'); card.className = 'clip';
    if (item.video) { const v = document.createElement('video'); v.src = fileUrl(item.video); v.controls = true; v.loop = true; v.preload = 'metadata'; card.append(v); }
    const meta = document.createElement('div'); meta.className = 'meta';
    const b = document.createElement('b'); b.textContent = item.info.prompt || '(no prompt)';
    const s = document.createElement('span');
    s.textContent = `${(item.info.seconds || 0).toFixed(2)} s · ${item.info.outWidth || item.info.width}×${item.info.outHeight || item.info.height} · ${item.info.quality} · seed ${item.info.seed}` + (item.info.renderSeconds ? ` · took ${fmt(item.info.renderSeconds)}` : ' · not finished');
    meta.append(b, s);
    const act = document.createElement('div'); act.className = 'actions';
    const open = document.createElement('button'); open.className = 'ghost'; open.textContent = 'Open folder'; open.onclick = () => tw.show(item.video || item.dir);
    const again = document.createElement('button'); again.className = 'ghost'; again.textContent = 'Use these settings';
    again.onclick = async () => {
      const i = item.info;
      $('prompt').value = i.prompt || ''; $('seconds').value = i.seconds; $('secondsNum').value = i.seconds; $('fps').value = i.fps;
      $('quality').value = i.quality; $('steps').value = i.steps; $('cfg').value = i.cfg; $('shift').value = i.shift || ''; $('seed').value = i.seed;
      const tier = i.tier || P.tierOf(i.width, i.height); if (tier) $('tier').value = tier;
      if (i.shape) $('shape').value = i.shape;
      if (i.startImage) await setImage('start', i.startImage).catch(() => {});
      if (i.endImage) await setImage('end', i.endImage).catch(() => {}); else clearImage('end');
      showTab('make'); saveForm();
    };
    act.append(open, again);
    card.append(meta, act);
    box.append(card);
  }
}

// ---------- start ----------
loadForm();
refreshStatus().then(() => {
  if (!isReady(state.status)) showTab('setup');
});
updateLabels();
window.__tw = { state, setImage, framesToVideo, buildRequest, showTab, play };
