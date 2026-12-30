'use strict';
// Runs stable-diffusion.cpp (sd-cli) once per piece and joins the frames.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const plan = require('./plan');

function listFrames(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => /\.png$/i.test(f)).sort().map(f => path.join(dir, f));
}

// Windows exit codes that mean a missing library rather than a real error.
function explainExit(code) {
  if (code === 3221225781 || code === -1073741515 || code === 3221225595 || code === -1073741701) {
    return 'The engine could not start because Windows is missing the Microsoft Visual C++ Redistributable (x64). ' +
      'It is a free Microsoft download (search "VC++ redistributable x64" on microsoft.com). Install it once, then try again.';
  }
  if (code === 3221225477 || code === -1073741819) return 'The engine crashed (access violation). Updating the graphics driver often fixes this; Processor only under Advanced is the fallback.';
  return `The engine stopped with code ${code}`;
}

class Job {
  constructor(opts, hooks) {
    this.o = opts;          // everything the screen sent, plus resolved file paths
    this.h = hooks;         // { event(type, data), prepImage(src, dst, w, h) }
    this.child = null;
    this.cancelled = false;
  }

  emit(type, data) { this.h.event(type, data); }

  cancel() {
    this.cancelled = true;
    if (this.child) {
      try { this.child.kill(); } catch (_) {}
    }
  }

  runPiece(args, logPath) {
    return new Promise((resolve, reject) => {
      const engine = this.o.enginePath;
      const env = { ...process.env };
      const dir = path.dirname(engine);
      // Let sd-cli find its own libraries next to it.
      if (process.platform === 'linux') env.LD_LIBRARY_PATH = dir + (env.LD_LIBRARY_PATH ? ':' + env.LD_LIBRARY_PATH : '');
      if (process.platform === 'win32') env.PATH = dir + ';' + (env.PATH || '');
      const log = fs.createWriteStream(logPath, { flags: 'a' });
      log.write(`\n$ ${path.basename(engine)} ${args.map(a => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}\n\n`);
      const child = spawn(engine, args, { cwd: dir, env, windowsHide: true });
      this.child = child;
      let memoryHint = false;
      const run = plan.trackRun(this.o.highNoiseModel ? plan.schedule14(this.o.steps, this.o.shift).sigmas.length - 1 : Number(this.o.steps));
      let tail = [];
      const onData = buf => {
        const text = buf.toString();
        log.write(text);
        for (const raw of text.split(/[\r\n]+/)) {
          const line = raw.trim();
          if (!line) continue;
          tail.push(line); if (tail.length > 40) tail.shift();
          const p = run.feed(line);
          if (!p) continue;
          if (p.type === 'memory') memoryHint = true;
          else this.emit(p.type, p.data);
        }
        this.emit('log', text);
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', err => { log.end(); reject(err); });
      child.on('close', (code, signal) => {
        log.end();
        this.child = null;
        if (this.cancelled) return reject(new Error('cancelled'));
        if (code === 0) return resolve();
        // Linux kills a program outright when memory runs out; there is no message.
        const killed = signal === 'SIGKILL';
        const e = new Error(killed ? 'The system stopped the engine, most likely to free memory.' : explainExit(code));
        e.memory = memoryHint || killed;
        e.stage = run.stage;
        e.tail = tail.slice(-12).join('\n');
        reject(e);
      });
    });
  }

  async run() {
    const o = this.o;
    const t0 = Date.now();
    const { total, timing, pieces } = plan.planClip(o);
    const jobDir = o.jobDir;
    const inputs = path.join(jobDir, 'inputs');
    const frames = path.join(jobDir, 'frames');
    fs.mkdirSync(inputs, { recursive: true });
    fs.mkdirSync(frames, { recursive: true });
    const logPath = path.join(jobDir, 'engine-log.txt');

    this.emit('phase', { phase: 'Getting your images ready' });
    const start = path.join(inputs, 'start.png');
    const whole = plan.wholeOf(o);
    await this.h.prepImage(o.startImage, start, o.width, o.height, whole);
    let end = null;
    if (o.endImage) {
      end = path.join(inputs, 'end.png');
      await this.h.prepImage(o.endImage, end, o.width, o.height, whole);
    }

    const baseSeed = Number(o.seed);
    const info = {
      app: 'Wanwave', version: o.appVersion, made: new Date().toISOString(),
      prompt: o.prompt, negative: o.cfg > 1 ? o.negative : '', seconds: plan.secondsFor(total, o.fps),
      fps: o.fps, frames: total, width: o.width, height: o.height, outWidth: o.outWidth || o.width, outHeight: o.outHeight || o.height, tier: o.tier, shape: o.shape, quality: o.quality,
      steps: o.steps, cfg: o.cfg, shift: o.shift, lowMem: !!o.lowMem, animation: !!o.animation, onTwos: !!o.onTwos, scheduler: o.highNoiseModel ? '14b-exact' : 'simple', seed: baseSeed, pieces: pieces.map(p => p.frames),
      // What each part was asked to do, when the prompt had timings in it.
      timings: timing ? pieces.map(p => ({ from: p.from / o.fps, to: p.to / o.fps, prompt: p.prompt })) : null,
      model: path.basename(o.diffusionModel), highNoiseModel: o.highNoiseModel ? path.basename(o.highNoiseModel) : null, textEncoder: path.basename(o.textEncoder),
      decoder: o.tae ? path.basename(o.tae) : path.basename(o.vae), device: o.device,
      startImage: o.startImage, endImage: o.endImage || null
    };
    fs.writeFileSync(path.join(jobDir, 'settings.json'), JSON.stringify(info, null, 2));

    this.emit('plan', { total, pieces: pieces.map(p => p.frames), jobDir });
    let pieceStart = start;
    const pieceDirs = [];
    for (const piece of pieces) {
      if (this.cancelled) throw new Error('cancelled');
      const isLast = piece.index === pieces.length - 1;
      const dir = path.join(jobDir, 'pieces', `piece-${piece.index + 1}`);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      this.emit('piece', { index: piece.index, count: pieces.length, frames: piece.frames, text: piece.text || '' });
      const args = plan.buildArgs({
        ...o,
        prompt: piece.prompt,
        startImage: pieceStart,
        endImage: isLast ? end : null,
        frames: piece.frames,
        seed: baseSeed + piece.index,
        outputPattern: path.join(dir, 'f_%04d.png')
      });
      await this.runPiece(args, logPath);
      const got = listFrames(dir);
      if (got.length < 2) throw new Error('The engine finished but saved no frames. The engine log in the clip folder says why.');
      pieceDirs.push(dir);
      pieceStart = got[got.length - 1];
    }

    // Join pieces: keep every frame of the first piece, then skip each later
    // piece's first frame because it repeats the frame before it.
    this.emit('phase', { phase: 'Joining frames' });
    let n = 0;
    const out = [];
    for (const [i, dir] of pieceDirs.entries()) {
      for (const [j, f] of listFrames(dir).entries()) {
        if (i > 0 && j === 0) continue;
        const dst = path.join(frames, `frame_${String(++n).padStart(4, '0')}.png`);
        if (this.h.resizeFrame && o.outWidth) {
          if (n % 4 === 1) this.emit('phase', { phase: `Saving at ${o.outWidth}×${o.outHeight} (${n} of ${total})` });
          await this.h.resizeFrame(f, dst, o.outWidth, o.outHeight);
          await new Promise(r => setImmediate(r)); // big pictures take a while; keep the window alive
        }
        else fs.copyFileSync(f, dst);
        out.push(dst);
      }
    }
    if (!o.keepPieces) fs.rmSync(path.join(jobDir, 'pieces'), { recursive: true, force: true });
    info.renderSeconds = Math.round((Date.now() - t0) / 1000);
    info.framesMade = out.length;
    fs.writeFileSync(path.join(jobDir, 'settings.json'), JSON.stringify(info, null, 2));
    return { frames: out, jobDir, info };
  }
}

module.exports = { Job, listFrames, explainExit };
