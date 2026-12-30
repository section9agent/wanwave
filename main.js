'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const plan = require('./src/lib/plan');
const { CATALOG, quantOf, NEEDS, quantSetting, resolveHf, findLocal } = require('./src/lib/models');
const { download, getJson, plainError } = require('./src/lib/download');
const { Job, explainExit } = require('./src/lib/engine');
const { keepOld } = require('./src/lib/rename');

const OLD_NAME = 'Tweenwave'; // what the app was called up to 1.1.0

if (process.env.WANWAVE_USERDATA) app.setPath('userData', process.env.WANWAVE_USERDATA);
else app.setPath('userData', keepOld(app.getPath('userData'), path.join(app.getPath('appData'), OLD_NAME), 'settings.json', 'models'));

let win;
let job = null;
const downloads = new Map();
const dlState = {}; // per slot: { active, got, total } while downloading, { error } after a failure

// ---------- settings ----------
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function defaults() {
  const videos = app.getPath('videos') || app.getPath('home');
  return {
    modelsDir: path.join(app.getPath('userData'), 'models'),
    outputDir: keepOld(path.join(videos, 'Wanwave'), path.join(videos, OLD_NAME)),
    enginePath: '',
    quant: 'Q4_K_M',
    quant14: 'Q3_K_S', // Q2_K saves 1.2 GB but makes flat colours blotchy,
    teQuant: 'Q3_K_S',
    files: {},
    forgotten: {}, // slots the user pressed Forget on: don't pick them up again by name
    lastSpeed: null
  };
}
function loadSettings() {
  try { return { ...defaults(), ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; } catch (_) { return defaults(); }
}
function saveSettings(s) {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}
let settings;

function bundledEngine() {
  const exe = process.platform === 'win32' ? 'sd-cli.exe' : 'sd-cli';
  const base = app.isPackaged
    ? path.join(process.resourcesPath, 'engine')
    : path.join(__dirname, 'engine', process.platform === 'win32' ? 'win' : 'linux');
  return path.join(base, exe);
}
const enginePath = () => settings.enginePath || bundledEngine();

function modelNames() {
  try { return fs.readdirSync(settings.modelsDir); } catch (_) { return []; }
}
function lookInFolder(key, names) {
  if (settings.forgotten && settings.forgotten[key]) return {};
  return findLocal(key, names, settings[quantSetting(key)]);
}

// Which file a model slot points to: one the user picked or downloaded, or else
// one that is already sitting in the Models folder under its usual name.
function slotPath(key, names = modelNames()) {
  const picked = settings.files[key];
  const found = lookInFolder(key, names).file;
  if (picked && fs.existsSync(picked)) {
    // Changed the size, and that size is already here? Use it. A file picked from
    // some other folder stays as it is.
    const want = settings[quantSetting(key)];
    const swap = found && path.dirname(picked) === settings.modelsDir && quantOf(picked) !== want && quantOf(found) === want;
    return swap ? path.join(settings.modelsDir, found) : picked;
  }
  return found ? path.join(settings.modelsDir, found) : null;
}

function statusOf() {
  const slots = {};
  const names = modelNames();
  for (const key of Object.keys(CATALOG)) {
    const p = slotPath(key, names);
    let partial = 0;
    // The menu says which size you want; the file name says which size you have.
    const want = CATALOG[key].sizes ? settings[quantSetting(key)] : null;
    const actual = want && p ? quantOf(p) : null;
    const wrongSize = !!(actual && actual !== want);
    if (!p || wrongSize) {
      const part = lookInFolder(key, names).part;
      try { if (part) partial = fs.statSync(path.join(settings.modelsDir, part)).size; } catch (_) {}
    }
    slots[key] = { label: CATALOG[key].label, path: p, ok: !!p, size: p ? fs.statSync(p).size : 0, want, actual, wrongSize, license: CATALOG[key].license, partial, dl: dlState[key] || null };
  }
  const e = enginePath();
  return {
    engine: { path: e, ok: fs.existsSync(e), bundled: !settings.enginePath },
    slots,
    quant: settings.quant, quant14: settings.quant14, teQuant: settings.teQuant,
    modelsDir: settings.modelsDir, outputDir: settings.outputDir,
    ram: Math.round(os.totalmem() / 1073741824), platform: process.platform,
    sizes: Object.fromEntries(Object.entries(CATALOG).map(([k, v]) => [k, v.sizes ? v.sizes : v.size])),
    lastSpeed: settings.lastSpeed
  };
}

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 980, minHeight: 680,
    backgroundColor: '#070b1e', title: 'Wanwave',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  win.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  settings = loadSettings();
  createWindow();
  if (process.env.WANWAVE_SELFTEST) require('./test/selftest-main')(win, ipcMain);
});
app.on('window-all-closed', () => { if (job) job.cancel(); app.quit(); });

const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };

// ---------- images ----------
function loadImage(p) {
  const img = nativeImage.createFromPath(p);
  if (img.isEmpty()) throw new Error(`Couldn't open ${path.basename(p)} as a picture (PNG, JPG, WebP or BMP work best)`);
  return img;
}
// whole: { width, height } of the start image when the clip follows its shape. A picture
// with the same proportions then goes in complete: it is only squeezed to the model's
// size (a few percent at most), and the finished clip is stretched back.
async function prepImage(src, dst, w, h, whole) {
  const img = loadImage(src);
  const { width, height } = img.getSize();
  let crop = plan.coverCrop(width, height, w, h);
  if (whole) crop = plan.coverCrop(width, height, whole.width, whole.height, 0.02);
  const out = img.crop(crop).resize({ width: w, height: h, quality: 'best' });
  const size = out.getSize();
  const flat = nativeImage.createFromBitmap(plan.flattenOnWhite(out.toBitmap()), size);
  fs.writeFileSync(dst, flat.toPNG());
}

// The finished frames, at the size of the start image.
async function resizeFrame(src, dst, w, h) {
  const img = nativeImage.createFromPath(src);
  const { width, height } = img.getSize();
  if (width === w && height === h) fs.copyFileSync(src, dst);
  else fs.writeFileSync(dst, img.resize({ width: w, height: h, quality: 'best' }).toPNG());
}

ipcMain.handle('image:info', async (_e, p) => {
  const img = loadImage(p);
  const { width, height } = img.getSize();
  const thumb = img.resize(width > height ? { width: 512 } : { height: 512 });
  return { path: p, name: path.basename(p), width, height, thumb: thumb.toDataURL() };
});
ipcMain.handle('image:pick', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }] });
  return r.canceled ? null : r.filePaths[0];
});

// ---------- settings + setup ----------
ipcMain.handle('setup:status', () => statusOf());
ipcMain.handle('settings:set', (_e, patch) => {
  // The files in use don't change until the new size is here. Setup says so and
  // offers the download (see wrongSize in statusOf).
  for (const k of ['quant', 'quant14', 'teQuant', 'modelsDir', 'outputDir', 'enginePath']) if (k in patch) settings[k] = patch[k];
  saveSettings(settings);
  return statusOf();
});
ipcMain.handle('setup:pickFile', async (_e, key) => {
  const exts = key === 'engine' ? (process.platform === 'win32' ? ['exe'] : ['*']) : ['gguf', 'safetensors'];
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: key === 'engine' ? 'sd-cli' : 'Model files', extensions: exts }] });
  if (r.canceled) return statusOf();
  if (key === 'engine') settings.enginePath = r.filePaths[0];
  else {
    settings.files[key] = r.filePaths[0];
    delete settings.forgotten[key];
    delete dlState[key];
  }
  saveSettings(settings);
  return statusOf();
});
ipcMain.handle('setup:forget', (_e, key) => {
  if (key === 'engine') settings.enginePath = '';
  else { delete settings.files[key]; settings.forgotten[key] = true; delete dlState[key]; }
  saveSettings(settings);
  return statusOf();
});
ipcMain.handle('setup:pickFolder', async (_e, which) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled) return statusOf();
  settings[which === 'models' ? 'modelsDir' : 'outputDir'] = r.filePaths[0];
  saveSettings(settings);
  return statusOf();
});

ipcMain.handle('setup:download', async (_e, key) => {
  if (downloads.has(key)) return statusOf();
  const entry = CATALOG[key];
  const quant = settings[quantSetting(key)];
  const ctrl = new AbortController();
  downloads.set(key, ctrl);
  delete settings.forgotten[key];
  const report = info => send('download:progress', { key, ...info });
  const progress = (got, total) => { dlState[key] = { active: true, got, total }; report({ got, total }); };
  try {
    progress(0, 0);
    const { url, file } = await resolveHf(entry, quant, getJson);
    const dest = path.join(settings.modelsDir, file);
    if (!fs.existsSync(dest)) await download(url, dest, progress, ctrl.signal);
    settings.files[key] = dest;
    saveSettings(settings);
    delete dlState[key];
    report({ done: true });
  } catch (err) {
    // Kept until the next try, so the reason stays on screen.
    const error = ctrl.signal.aborted ? 'Paused. Press Resume to carry on where it stopped.' : plainError(err);
    dlState[key] = { error, paused: ctrl.signal.aborted };
    report({ error });
  } finally {
    downloads.delete(key);
  }
  return statusOf();
});
ipcMain.handle('setup:cancelDownload', (_e, key) => { const c = downloads.get(key); if (c) c.abort(); return true; });

// Ask the engine which graphics devices it can see.
ipcMain.handle('engine:check', () => new Promise(resolve => {
  const e = enginePath();
  if (!fs.existsSync(e)) return resolve({ ok: false, text: `The engine isn't at ${e}` });
  const env = { ...process.env };
  const dir = path.dirname(e);
  if (process.platform === 'linux') env.LD_LIBRARY_PATH = dir + (env.LD_LIBRARY_PATH ? ':' + env.LD_LIBRARY_PATH : '');
  if (process.platform === 'win32') env.PATH = dir + ';' + (env.PATH || '');
  let text = '';
  let child;
  try { child = spawn(e, ['--list-devices'], { cwd: dir, env, windowsHide: true }); } catch (err) { return resolve({ ok: false, text: err.message }); }
  const t = setTimeout(() => { try { child.kill(); } catch (_) {} }, 30000);
  child.stdout.on('data', d => { text += d; });
  child.stderr.on('data', d => { text += d; });
  child.on('error', err => { clearTimeout(t); resolve({ ok: false, text: err.message }); });
  child.on('close', code => { clearTimeout(t); resolve({ ok: code === 0, text: text.trim() || explainExit(code) }); });
}));

// ---------- making a clip ----------
// Answers with { ok: false, error } instead of throwing: a thrown error reaches
// the screen wrapped in Electron's "Error invoking remote method" wording.
ipcMain.handle('job:start', async (_e, req) => {
  if (job) return { ok: false, error: 'A clip is already being made. Wait for it to finish, or press Stop.' };
  const st = statusOf();
  const family = NEEDS[req.quality] ? req.quality : 'turbo';
  const is14 = family === 'fourteen';
  const NAMES = { high14: 'the 14B model part 1', low14: 'the 14B model part 2', turbo: 'the Turbo Wan model', standard: 'the Standard Wan model',
    textEncoder: 'the text reader', vae: 'the Wan 2.2 VAE', vae21: 'the Wan 2.1 VAE', tae: 'the tiny decoder', tae21: 'the tiny decoder for 14B' };
  const tiny = req.decoder !== 'tiny' ? null : is14 ? 'tae21' : 'tae';
  const needed = [...NEEDS[family]].map(k => [k, NAMES[k]]);
  if (tiny) needed.push([tiny, NAMES[tiny]]);
  const missing = needed.filter(([key]) => !st.slots[key].ok).map(([key, name]) => {
    const d = st.slots[key].dl;
    if (d && d.active) return { name, state: 'downloading', percent: d.total ? Math.floor(100 * d.got / d.total) : 0 };
    if (d && d.error && !d.paused) return { name, state: 'failed', reason: d.error };
    return { name, state: 'missing' };
  });
  if (!st.engine.ok) return { ok: false, setup: true, error: 'The engine file is missing. Open the Setup tab, or unzip Wanwave again.' };
  if (missing.length) return { ok: false, setup: true, error: plan.missingMessage(missing) };

  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const jobDir = path.join(settings.outputDir, `${stamp}_${plan.slug(req.prompt)}`);
  const opts = {
    ...req,
    appVersion: app.getVersion(),
    enginePath: enginePath(),
    diffusionModel: st.slots[is14 ? 'low14' : family].path,
    highNoiseModel: is14 ? st.slots.high14.path : null,
    textEncoder: st.slots.textEncoder.path,
    vae: st.slots[is14 ? 'vae21' : 'vae'].path,
    tae: tiny ? st.slots[tiny].path : null,
    jobDir
  };
  job = new Job(opts, { event: (type, data) => send('job:event', { type, data }), prepImage, resizeFrame });
  try {
    const result = await job.run();
    const speed = { frames: result.info.frames, pieces: result.info.pieces.length, seconds: result.info.renderSeconds, size: `${req.width}x${req.height}`, quality: req.quality, steps: req.steps, when: result.info.made };
    settings.lastSpeed = speed;
    saveSettings(settings);
    return { ok: true, jobDir: result.jobDir, frames: result.frames, info: result.info };
  } catch (err) {
    return { ok: false, cancelled: err.message === 'cancelled', error: err.message, memory: !!err.memory, stage: err.stage || '', tail: err.tail || '', jobDir };
  } finally {
    job = null;
  }
});
ipcMain.handle('job:cancel', () => { if (job) job.cancel(); return true; });

// A preview job: just prepares the two images at the right size, no AI.
ipcMain.handle('preview:prep', async (_e, req) => {
  const dir = path.join(app.getPath('temp'), 'wanwave-preview');
  fs.mkdirSync(dir, { recursive: true });
  const start = path.join(dir, 'start.png');
  const whole = plan.wholeOf(req);
  await prepImage(req.startImage, start, req.width, req.height, whole);
  let end = null;
  if (req.endImage) { end = path.join(dir, 'end.png'); await prepImage(req.endImage, end, req.width, req.height, whole); }
  return { start, end };
});

// Only files inside the output folder or the preview folder can be read or written.
function allowed(p) {
  const r = path.resolve(p);
  const roots = [path.resolve(settings.outputDir), path.resolve(app.getPath('temp'), 'wanwave-preview')];
  return roots.some(root => r === root || r.startsWith(root + path.sep));
}
ipcMain.handle('file:read', (_e, p) => { if (!allowed(p)) throw new Error('Not allowed'); return fs.readFileSync(p); });
ipcMain.handle('file:write', (_e, p, bytes) => {
  if (!allowed(p)) throw new Error('Not allowed');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.from(bytes));
  return p;
});
ipcMain.handle('file:saveAs', async (_e, src) => {
  if (!allowed(src)) throw new Error('Not allowed');
  const r = await dialog.showSaveDialog(win, { defaultPath: path.basename(src) });
  if (r.canceled) return null;
  fs.copyFileSync(src, r.filePath);
  return r.filePath;
});
ipcMain.handle('shell:show', (_e, p) => { shell.showItemInFolder(p); return true; });
ipcMain.handle('shell:open', (_e, p) => shell.openPath(p));
ipcMain.handle('preview:outputPath', (_e, name) => path.join(settings.outputDir, 'previews', name));

ipcMain.handle('history:list', () => {
  const dir = settings.outputDir;
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'settings.json')))
    .map(d => {
      const p = path.join(dir, d.name);
      let info = {};
      try { info = JSON.parse(fs.readFileSync(path.join(p, 'settings.json'), 'utf8')); } catch (_) {}
      const video = ['clip.mp4', 'clip.webm'].map(f => path.join(p, f)).find(f => fs.existsSync(f)) || null;
      return { dir: p, name: d.name, info, video };
    })
    .sort((a, b) => b.name.localeCompare(a.name))
    .slice(0, 40);
});
