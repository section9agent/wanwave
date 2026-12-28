'use strict';
// Pure helpers: frame math, piece planning and sd-cli argument building.
// No Electron imports here, so this file can be tested with plain Node.

const MAX_SECONDS = 15;

// Wan 2.2 TI2V wants a frame count of 4n + 1 (its video VAE packs 4 frames per step).
function framesFor(seconds, fps) {
  const s = Math.min(Math.max(Number(seconds) || 0, 0.25), MAX_SECONDS);
  const intervals = Math.max(4, Math.round((s * fps) / 4) * 4);
  return intervals + 1;
}

function secondsFor(frames, fps) {
  return (frames - 1) / fps;
}

// Split one clip into pieces. Each piece shares its first frame with the
// last frame of the piece before it, so the joined clip has no jump.
// mode: 'auto' | 'chain' | 'single'
function planPieces(totalFrames, mode, maxPieceFrames) {
  const maxIntervals = Math.max(4, Math.floor((maxPieceFrames - 1) / 4) * 4);
  const totalIntervals = totalFrames - 1;
  const chain = mode === 'chain' || (mode === 'auto' && totalIntervals > maxIntervals);
  if (!chain || totalIntervals <= maxIntervals) {
    return [{ index: 0, frames: totalFrames }];
  }
  const count = Math.ceil(totalIntervals / maxIntervals);
  const units = totalIntervals / 4; // number of 4-frame blocks to share out
  const base = Math.floor(units / count);
  let extra = units - base * count;
  const pieces = [];
  for (let i = 0; i < count; i++) {
    let u = base + (extra > 0 ? 1 : 0);
    if (extra > 0) extra--;
    pieces.push({ index: i, frames: u * 4 + 1 });
  }
  return pieces;
}

// Pick a 480p-class size from the start image's shape.
// Sizes are multiples of 32, which Wan 2.2 TI2V needs.
const SIZES = {
  '480p': { landscape: [832, 480], portrait: [480, 832], square: [640, 640] },
  'draft': { landscape: [480, 288], portrait: [288, 480], square: [384, 384] },
  '360p': { landscape: [640, 352], portrait: [352, 640], square: [480, 480] },
  '720p': { landscape: [1280, 704], portrait: [704, 1280], square: [960, 960] }
};

function pickSize(tier, shape, imgW, imgH) {
  const table = SIZES[tier] || SIZES['480p'];
  let s = shape;
  if (!s || s === 'auto') {
    const r = imgW && imgH ? imgW / imgH : 16 / 9;
    s = r > 1.2 ? 'landscape' : r < 0.83 ? 'portrait' : 'square';
  }
  const [w, h] = table[s] || table.landscape;
  return { width: w, height: h, shape: s };
}

// Center "cover" crop: the part of the source image that fills the target shape.
function coverCrop(srcW, srcH, dstW, dstH) {
  const target = dstW / dstH;
  const src = srcW / srcH;
  if (src > target) {
    const w = Math.round(srcH * target);
    return { x: Math.round((srcW - w) / 2), y: 0, width: w, height: srcH };
  }
  const h = Math.round(srcW / target);
  return { x: 0, y: Math.round((srcH - h) / 2), width: srcW, height: h };
}

const DEFAULT_NEGATIVE =
  '色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走';

const ANIMATION_STYLE =
  'Flat 2D hand-drawn animation, cel shading, clean line art, solid flat colors. The drawing style stays exactly the same.';
const ANIMATION_NEGATIVE =
  'photorealistic, live action, 3D render, realistic lighting, realistic skin and textures, film grain, motion blur, morphing, warping, ghosting, extra lines, blurry, low quality, JPEG artifacts, subtitles';

// Pictures with see-through areas (common for drawn frames) are put on white.
// bgra: raw pixels with the color already scaled by alpha, changed in place.
function flattenOnWhite(bgra) {
  for (let i = 0; i < bgra.length; i += 4) {
    const gap = 255 - bgra[i + 3];
    if (!gap) continue;
    for (let c = 0; c < 3; c++) bgra[i + c] = Math.min(255, bgra[i + c] + gap);
    bgra[i + 3] = 255;
  }
  return bgra;
}

// Which generated frame to show at position i. "On twos" holds every other
// drawing for two frames, the way most hand-drawn animation is timed.
function shownFrame(i, onTwos) { return onTwos ? i - (i % 2) : i; }

// Presets for the model choices.
const QUALITY = {
  fourteen: { steps: 4, cfg: 1, sampler: 'euler', shift: '5' },
  turbo: { steps: 4, cfg: 1, sampler: 'euler', shift: '' },
  standard: { steps: 25, cfg: 5, sampler: 'euler', shift: '5' }
};

// When to add how much noise for the 14B model, and when to swap its two halves.
// It was trained on exact points (1000, 750, 500, 250 of 1000, bent by shift 5),
// so the engine is given those numbers instead of being left to pick its own.
// The motion half handles everything at or above 0.9, the detail half the rest.
const SWAP_14B = 0.9;
function schedule14(steps, shift) {
  const n = Math.max(2, Math.round(Number(steps)) || 4);
  const s = Number(shift) > 0 ? Number(shift) : 5;
  const sigmas = [];
  for (let i = 0; i < n; i++) {
    const t = 1 - i / n;
    sigmas.push(s * t / (1 + (s - 1) * t));
  }
  // Each half always gets at least one step.
  const high = Math.min(n - 1, Math.max(1, sigmas.filter(x => x >= SWAP_14B).length));
  return { sigmas: [...sigmas, 0], high, low: n - high };
}

// Split a free-text "extra arguments" box into argv entries, honoring quotes.
function splitArgs(text) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(text || ''))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

// Build the sd-cli command line for one piece.
function buildArgs(o) {
  let prompt = (o.prompt || '').trim();
  let negative = o.negative;
  if (o.animation) {
    // Without this the model tends to treat a drawing like filmed footage.
    if (prompt && !/[.!?]$/.test(prompt)) prompt += '.';
    prompt = `${prompt} ${ANIMATION_STYLE}`.trim();
    if (negative === DEFAULT_NEGATIVE) negative = ANIMATION_NEGATIVE;
  }
  const two = o.highNoiseModel ? schedule14(o.steps, o.shift) : null;
  const a = ['-M', 'vid_gen',
    '--diffusion-model', o.diffusionModel,
    '--vae', o.vae,
    '--t5xxl', o.textEncoder,
    '-p', prompt,
    '-i', o.startImage,
    '-W', String(o.width), '-H', String(o.height),
    '--video-frames', String(o.frames),
    '--fps', String(o.fps),
    '--steps', String(two ? two.low : o.steps),
    '--cfg-scale', String(o.cfg),
    '--sampling-method', o.sampler || 'euler',
    '-s', String(o.seed),
    '-o', o.outputPattern,
    '-v'];
  if (two) {
    a.push('--high-noise-diffusion-model', o.highNoiseModel, '--high-noise-steps', String(two.high),
      '--sigmas', two.sigmas.map(x => x.toFixed(4)).join(','));
  } else {
    // Spaces the steps the way the 5B models were trained. The engine's own
    // default spends the last of the 4 Turbo steps on almost nothing and makes
    // one oversized jump before it, which wrecks the picture.
    a.push('--scheduler', 'simple');
    if (o.shift !== '' && o.shift !== undefined && o.shift !== null) a.push('--flow-shift', String(o.shift));
  }
  if (o.endImage) a.push('--end-img', o.endImage);
  if (o.cfg > 1 && negative) a.push('-n', negative);
  if (o.tae) a.push('--tae', o.tae);
  // 14B with the tiny decoder: small tiles, but the whole clip in one go. Decoding
  // it a few frames at a time restarts the decoder part-way, and the colours jump
  // there (measured: beige turned near white at frame 12 of 17). Small tiles also
  // take a third of the memory: 540 MB instead of 1.7 GB for that clip.
  const whole = !!(two && o.tae);
  if (o.vaeTiling || o.lowMem) a.push('--vae-tiling', '--vae-tile-size', o.vaeTileSize || (whole ? '128x128' : '256x256'));
  // Low memory: read each model from its file only while it is in use, and turn
  // the video into pictures a few frames at a time. --offload-to-cpu would keep a
  // full copy in main memory, which on built-in graphics is the same memory the
  // chip computes in, so the model ends up there twice.
  // Without --disable-prefetch the engine reads the second 14B half while the first
  // is still working: about 10 GB at the peak instead of 5.8.
  if (o.lowMem) {
    a.push('--params-backend', 'disk', '--disable-prefetch');
    if (!whole) a.push('--temporal-tiling');
  } else if (o.offload) a.push('--offload-to-cpu');
  const backends = [];
  if (o.device === 'cpu') backends.push('cpu');
  else if (o.textOnCpu) backends.push('te=cpu');
  if (backends.length) a.push('--backend', backends.join(','));
  if (o.maxVram) a.push('--max-vram', String(o.maxVram));
  if (o.lowMem) a.push('--attn-type', 'flash');
  else if (o.flashAttn) a.push('--flash-attn', 'off,diffusion=on');
  if (o.threads) a.push('-t', String(o.threads));
  a.push(...splitArgs(o.extraArgs));
  return a;
}

// Read sd-cli console output and pull out progress.
const STEP_RE = /(\d+)\/(\d+)\s*-\s*([\d.]+)\s*(s\/it|it\/s)/;
function parseProgress(line) {
  const m = STEP_RE.exec(line);
  if (m) {
    const step = Number(m[1]);
    const total = Number(m[2]);
    let secPerStep = Number(m[3]);
    if (m[4] === 'it/s' && secPerStep > 0) secPerStep = 1 / secPerStep;
    return { kind: 'step', step, total, secPerStep };
  }
  const l = line.toLowerCase();
  // Checked first: these lines often also say "loading" or "decode".
  if (l.includes('out of memory') || l.includes('failed to allocate') || l.includes('outofdevicememory') || l.includes('outofhostmemory')) {
    return { kind: 'error', hint: 'memory' };
  }
  if (l.includes('sampling started')) return { kind: 'phase', phase: 'Making frames' };
  if (l.includes('loading')) return { kind: 'phase', phase: 'Loading models' };
  if (l.includes('decod')) return { kind: 'phase', phase: 'Turning it into pictures' };
  if (l.includes('encod')) return { kind: 'phase', phase: 'Reading the prompt and images' };
  if (l.includes('images saved') || l.includes('save result')) return { kind: 'phase', phase: 'Saving frames' };
  return null;
}

// Follows one engine run from its output. The engine prints the same kind of bar
// for three different jobs (reading the drawings, making frames, turning frames
// into pictures), so a bar only means something once you know which job is on.
// The 14B model also samples in two rounds, each counting from 1.
// feed(line) returns { type: 'step' | 'phase' | 'memory', data } or null.
function trackRun(totalSteps) {
  let stage = 'reading';
  let done = 0;      // steps finished in earlier rounds
  let round = 0;     // steps in the round that is running
  const phase = text => ({ type: 'phase', data: { phase: text } });
  return {
    get stage() { return stage; },
    feed(line) {
      const start = /sampling started:.*\bsteps=(\d+)/.exec(line);
      if (start) {
        done += round;
        round = Number(start[1]);
        stage = 'frames';
        return phase('Making frames');
      }
      const p = parseProgress(line);
      if (!p) return null;
      if (p.kind === 'error') return { type: 'memory', data: p };
      if (p.kind === 'step') {
        if (stage === 'frames') {
          const step = done + p.step;
          if (step >= totalSteps) stage = 'pictures';
          return { type: 'step', data: { step, total: totalSteps, secPerStep: p.secPerStep } };
        }
        return phase(`${stage === 'reading' ? 'Reading your pictures' : 'Turning it into pictures'} (${p.step} of ${p.total})`);
      }
      // Files are loaded again and again in low-memory mode, and some start-up
      // lines mention decoding. Neither says anything new once frames are going.
      if (p.phase === 'Saving frames') return phase(p.phase);
      if (stage === 'reading' && p.phase !== 'Turning it into pictures') return phase(p.phase);
      return null;
    }
  };
}

function slug(text) {
  return (text || 'clip').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'clip';
}

// Say what is still missing before a clip can be made, in plain words.
// items: [{ name, state: 'missing' | 'downloading' | 'failed', percent, reason }]
function missingMessage(items) {
  const list = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
  const out = [];
  const missing = items.filter(i => i.state === 'missing').map(i => i.name);
  const busy = items.filter(i => i.state === 'downloading').map(i => i.percent ? `${i.name} (${i.percent}%)` : i.name);
  if (missing.length) out.push(`Still to download: ${list(missing)}.\nOpen the Setup tab and press Download beside ${missing.length > 1 ? 'each one' : 'it'}.`);
  if (busy.length) out.push(`Still downloading: ${list(busy)}.`);
  for (const i of items.filter(x => x.state === 'failed')) out.push(`The download of ${i.name} didn't finish. ${i.reason}\nOpen the Setup tab to try it again.`);
  out.push('Once every needed file has a green tick on Setup, press Make the clip again.');
  return out.join('\n\n');
}

// What to say when a clip runs out of memory. stage is how far the engine got.
function memoryMessage(stage, lowMem, is14) {
  const where = { reading: ' while reading your prompt and pictures', frames: ' while making the frames', pictures: ' while turning the frames into pictures' }[stage] || '';
  const tips = lowMem ? [] : ['Tick Low-memory mode under Advanced.'];
  tips.push('Close your browser, Steam and other big programs.');
  if (stage === 'reading') tips.push('On Setup, set Text reader size to Small and download it.');
  if (is14) {
    tips.push('Make the clip shorter, for example 1 second.', 'Set Size to Draft 288p.');
    if (stage === 'frames') tips.push('On Setup, set 14B size to a smaller one and download both parts. Q2_K is the smallest, but it looks blotchy.');
  } else if (stage !== 'reading') {
    tips.push('Make the clip shorter, for example 1 second.', 'Set Size to 480p. Avoid 360p, which garbles the picture.', 'Under Advanced, set Max piece length to 3 s.');
    if (stage === 'pictures') tips.push('Under Advanced, keep the Decoder on Tiny.');
    else tips.push('On Setup, set Model size to Small and download it.');
  }
  return `It ran out of memory${where}. Try these, in order:\n${tips.map((t, i) => `${i + 1}. ${t}`).join('\n')}`;
}

const TWPlanExports = {
  memoryMessage, flattenOnWhite, shownFrame, ANIMATION_STYLE, ANIMATION_NEGATIVE,
  missingMessage,
  MAX_SECONDS, schedule14, framesFor, secondsFor, planPieces, pickSize, coverCrop,
  buildArgs, parseProgress, trackRun, splitArgs, slug, DEFAULT_NEGATIVE, QUALITY, SIZES
};
if (typeof module !== 'undefined' && module.exports) module.exports = TWPlanExports;
else window.TWPlan = TWPlanExports;
