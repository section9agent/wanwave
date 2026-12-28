'use strict';
const assert = require('assert');
const p = require('../src/lib/plan');

// Frame math
assert.strictEqual(p.framesFor(5, 16), 81);
assert.strictEqual(p.framesFor(15, 16), 241);
assert.strictEqual(p.framesFor(99, 16), 241, 'capped at 15 s');
assert.strictEqual(p.framesFor(5, 24), 121);
assert.strictEqual(p.framesFor(0.1, 16), 5, 'minimum one block');
for (let s = 0.25; s <= 15; s += 0.25) {
  const f = p.framesFor(s, 16);
  assert.strictEqual((f - 1) % 4, 0, `4n+1 for ${s}`);
}

// Piece planning
function check(total, mode, max) {
  const pieces = p.planPieces(total, mode, max);
  const joined = pieces.reduce((n, x, i) => n + (i === 0 ? x.frames : x.frames - 1), 0);
  assert.strictEqual(joined, total, `joined frames for ${total}/${mode}/${max}`);
  for (const x of pieces) {
    assert.strictEqual((x.frames - 1) % 4, 0);
    assert.ok(x.frames <= max || pieces.length === 1, 'piece fits');
  }
  return pieces;
}
assert.strictEqual(check(81, 'auto', 81).length, 1);
assert.strictEqual(check(241, 'auto', 81).length, 3);
assert.deepStrictEqual(check(241, 'auto', 81).map(x => x.frames), [81, 81, 81]);
assert.strictEqual(check(241, 'single', 81).length, 1);
assert.strictEqual(check(161, 'auto', 121).length, 2);
assert.deepStrictEqual(check(161, 'auto', 121).map(x => x.frames), [81, 81]);
for (let f = 5; f <= 241; f += 4) { check(f, 'auto', 81); check(f, 'chain', 61); }

// Sizes
assert.deepStrictEqual(p.pickSize('480p', 'auto', 1920, 1080), { width: 832, height: 480, shape: 'landscape' });
assert.deepStrictEqual(p.pickSize('480p', 'auto', 1080, 1920), { width: 480, height: 832, shape: 'portrait' });
assert.deepStrictEqual(p.pickSize('480p', 'auto', 1000, 1000), { width: 640, height: 640, shape: 'square' });
for (const tier of Object.values(p.SIZES)) for (const [w, h] of Object.values(tier)) {
  assert.strictEqual(w % 32, 0); assert.strictEqual(h % 32, 0);
}

// Crop
assert.deepStrictEqual(p.coverCrop(1920, 1080, 832, 480), { x: 24, y: 0, width: 1872, height: 1080 });
assert.deepStrictEqual(p.coverCrop(1000, 1000, 832, 480), { x: 0, y: 212, width: 1000, height: 577 });

// Args
const args = p.buildArgs({
  diffusionModel: 'm.gguf', vae: 'v.safetensors', textEncoder: 't.gguf', prompt: 'a cat jumps',
  startImage: 's.png', endImage: 'e.png', width: 832, height: 480, frames: 81, fps: 16,
  steps: 4, cfg: 1, sampler: 'euler', seed: 42, outputPattern: 'out/f_%04d.png',
  negative: 'bad', shift: '', offload: true, textOnCpu: true, vaeTiling: true,
  extraArgs: '--foo "two words"'
});
assert.ok(args.includes('--end-img'));
assert.ok(!args.includes('-n'), 'no negative prompt at cfg 1');
assert.ok(!args.includes('--flow-shift'));
assert.deepStrictEqual(args.slice(args.indexOf('--backend'), args.indexOf('--backend') + 2), ['--backend', 'te=cpu']);
assert.deepStrictEqual(args.slice(-2), ['--foo', 'two words']);
const cpuArgs = p.buildArgs({ diffusionModel: 'm', vae: 'v', textEncoder: 't', startImage: 's', width: 1, height: 1, frames: 5, fps: 16, steps: 25, cfg: 5, seed: 1, outputPattern: 'o', negative: 'bad', shift: '5', device: 'cpu', textOnCpu: true });
assert.ok(cpuArgs.includes('-n') && cpuArgs.includes('--flow-shift'));
assert.ok(!cpuArgs.includes('--end-img'));
assert.strictEqual(cpuArgs[cpuArgs.indexOf('--backend') + 1], 'cpu');

// Progress parsing (formats from stable-diffusion.cpp console_output.cpp)
assert.deepStrictEqual(p.parseProgress('  |=====>      | 2/4 - 31.25s/it 01:02'), { kind: 'step', step: 2, total: 4, secPerStep: 31.25 });
const fast = p.parseProgress('|====| 3/20 - 2.00it/s');
assert.strictEqual(fast.secPerStep, 0.5);
assert.strictEqual(p.parseProgress('[INFO] sampling started: method=euler, steps=4').phase, 'Making frames');
assert.strictEqual(p.parseProgress('ggml_vulkan: ErrorOutOfDeviceMemory').hint, 'memory');
assert.strictEqual(p.parseProgress('hello'), null);

assert.strictEqual(p.slug('A cat Jumps over the moon!!'), 'a-cat-jumps-over-the-moon');
{
  const base = { diffusionModel: 'm', vae: 'v', textEncoder: 't', startImage: 's', width: 640, height: 352, frames: 17, fps: 16, steps: 4, cfg: 1, seed: 1, outputPattern: 'o', offload: true, textOnCpu: true, device: 'gpu' };
  const low = p.buildArgs({ ...base, lowMem: true }).join(' ');
  assert.ok(low.includes('--params-backend disk') && low.includes('--temporal-tiling') && low.includes('--disable-prefetch') && low.includes('--vae-tiling') && low.includes('--attn-type flash'));
  assert.ok(!low.includes('--offload-to-cpu') && !low.includes('--flash-attn'));
  const off = p.buildArgs({ ...base, lowMem: false }).join(' ');
  assert.ok(off.includes('--offload-to-cpu') && !off.includes('--params-backend'));
  assert.equal(p.parseProgress('[ERROR] failed to allocate compute buffer while loading').hint, 'memory');
  assert.ok(p.memoryMessage('frames', true).includes('480p'));
}
{
  const base = { diffusionModel: 'm', vae: 'v', textEncoder: 't', startImage: 's', width: 1280, height: 704, frames: 33, fps: 16, steps: 4, cfg: 5, seed: 1, outputPattern: 'o', prompt: 'the fox turns', negative: p.DEFAULT_NEGATIVE, device: 'gpu' };
  const at = (args, flag) => args[args.indexOf(flag) + 1];
  const anim = p.buildArgs({ ...base, animation: true });
  assert.equal(at(anim, '--scheduler'), 'simple');
  assert.equal(at(anim, '-p'), `the fox turns. ${p.ANIMATION_STYLE}`);
  assert.equal(at(anim, '-n'), p.ANIMATION_NEGATIVE);
  assert.equal(at(p.buildArgs({ ...base, animation: true, negative: 'mine' }), '-n'), 'mine');
  assert.equal(at(p.buildArgs(base), '-p'), 'the fox turns');
  // see-through pixel -> white, half-covered black -> grey, solid untouched
  assert.deepEqual([...p.flattenOnWhite(Buffer.from([0,0,0,0, 0,0,0,128, 10,20,30,255]))], [255,255,255,255, 127,127,127,255, 10,20,30,255]);
  assert.deepEqual([0,1,2,3,4].map(i => p.shownFrame(i, true)), [0,0,2,2,4]);
  assert.ok(!p.memoryMessage('frames', true).includes('Set Size to 360p'));
  assert.deepEqual(p.pickSize('720p', 'auto', 1920, 1080), { width: 1280, height: 704, shape: 'landscape' });
}
console.log('plan tests passed');

// ---------- 14B: first + last drawing ----------
{
  const at = (args, flag) => args[args.indexOf(flag) + 1];
  // The four points the 4-step model was trained on: 1000, 750, 500, 250 with shift 5.
  assert.deepEqual(p.schedule14(4, 5).sigmas.map(x => +x.toFixed(4)), [1, 0.9375, 0.8333, 0.625, 0]);
  assert.deepEqual([p.schedule14(4, 5).high, p.schedule14(4, 5).low], [2, 2]);
  for (const n of [2, 3, 6, 8, 20]) for (const s of [1, 3, 5, 12]) {
    const r = p.schedule14(n, s);
    assert.ok(r.high >= 1 && r.low >= 1 && r.high + r.low === n && r.sigmas.length === n + 1);
  }
  const base = { diffusionModel: 'low.gguf', highNoiseModel: 'high.gguf', vae: 'v', textEncoder: 't', startImage: 's', endImage: 'e', width: 480, height: 288, frames: 17, fps: 16, ...p.QUALITY.fourteen, seed: 1, outputPattern: 'o', lowMem: true, device: 'gpu' };
  const a = p.buildArgs(base);
  assert.equal(at(a, '--diffusion-model'), 'low.gguf');
  assert.equal(at(a, '--high-noise-diffusion-model'), 'high.gguf');
  assert.equal(at(a, '--end-img'), 'e');
  assert.equal(at(a, '--sigmas'), '1.0000,0.9375,0.8333,0.6250,0.0000');
  assert.deepEqual([at(a, '--steps'), at(a, '--high-noise-steps')], ['2', '2']);
  assert.ok(!a.includes('--scheduler') && !a.includes('--flow-shift'));
  assert.ok(!p.buildArgs({ ...base, highNoiseModel: null }).includes('--sigmas'), '5B is untouched');

  // Lines copied from a real 14B run. The first bar is the drawings being read, not a step.
  const run = p.trackRun(4);
  assert.equal(run.feed('|=====>   | 1/4 -  61.54s/it - ETA 03:04').data.phase, 'Reading your pictures (1 of 4)');
  assert.equal(run.stage, 'reading');
  run.feed('[I] sampling started: method=euler, steps=2 --- sampling.cpp:59');
  assert.deepEqual(run.feed('|===>  | 2/2 - 30.00s/it').data, { step: 2, total: 4, secPerStep: 30 });
  assert.equal(run.feed('[I] loading 1095/1095 tensors from low.gguf'), null);
  run.feed('[I] sampling started: method=euler, steps=2 --- sampling.cpp:59');
  assert.equal(run.feed('|===>  | 1/2 - 30.00s/it').data.step, 3);
  assert.equal(run.stage, 'frames');
  assert.equal(run.feed('|===>  | 2/2 - 30.00s/it').data.step, 4);
  assert.equal(run.stage, 'pictures');
  assert.equal(run.feed('|===>  | 1/6 - 9.00s/it').data.phase, 'Turning it into pictures (1 of 6)');
}
{
  const m = require('../src/lib/models');
  const list = async () => ['high_noise', 'high_noise_1030', 'high_noise_260412', 'low_noise_260412'].map(d => ({ type: 'file', path: `${d}/x_${d}-Q2_K.gguf`, size: 1 }));
  const names = ['wan2.2_i2v_A14b_high_noise_lightx2v_4step_720p_260412-Q2_K.gguf', 'wan2.2_i2v_A14b_low_noise_lightx2v_4step_720p_260412-Q2_K.gguf'];
  assert.equal(m.findLocal('high14', names, 'Q2_K').file, names[0]);
  assert.equal(m.findLocal('low14', names, 'Q2_K').file, names[1]);
  assert.equal(m.findLocal('low14', names, 'Q3_K_S').file, undefined, 'another size does not count');
  for (const need of Object.values(m.NEEDS)) for (const k of need) assert.ok(m.CATALOG[k], k);
  (async () => {
    assert.ok((await m.resolveHf(m.CATALOG.high14, 'Q2_K', list)).url.includes('/high_noise_260412/'));
    assert.ok((await m.resolveHf(m.CATALOG.low14, 'Q2_K', list)).url.includes('/low_noise_260412/'));
    console.log('14B tests passed');
  })().catch(e => { console.error(e); process.exit(1); });
}
{
  const m = p.memoryMessage('pictures', true, true);
  assert.ok(m.includes('Draft 288p') && !m.includes('Tiny') && !m.includes('360p'));
  assert.ok(p.memoryMessage('reading', true, true).includes('Text reader size'));
}
{
  const base = { diffusionModel: 'l', highNoiseModel: 'h', vae: 'v', textEncoder: 't', startImage: 's', width: 480, height: 288, frames: 17, fps: 16, ...p.QUALITY.fourteen, seed: 1, outputPattern: 'o', lowMem: true };
  const tiny = p.buildArgs({ ...base, tae: 'x' }).join(' ');
  assert.ok(!tiny.includes('--temporal-tiling') && tiny.includes('--vae-tile-size 128x128') && tiny.includes('--disable-prefetch'), 'no colour jump');
  assert.ok(p.buildArgs(base).join(' ').includes('--temporal-tiling'), 'full decoder still goes a few frames at a time');
}
{
  const fs = require('fs'), path = require('path');
  const { keepOld } = require('../src/lib/rename');
  const d = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ww-'));
  const now = path.join(d, 'Wanwave'), old = path.join(d, 'Tweenwave');
  assert.strictEqual(keepOld(now, old, 's.json'), now, 'new user gets the new folder');
  fs.mkdirSync(old); fs.writeFileSync(path.join(old, 's.json'), '{}'); fs.mkdirSync(now);
  assert.strictEqual(keepOld(now, old, 's.json'), old, 'old folder kept, even if an empty new one exists');
  fs.writeFileSync(path.join(now, 's.json'), '{}');
  assert.strictEqual(keepOld(now, old, 's.json'), now, 'new folder wins once in use');
  fs.rmSync(d, { recursive: true });
}
{
  const { quantOf, CATALOG } = require('../src/lib/models');
  const names = { 'wan2.2_i2v_A14b_low_noise_lightx2v_4step_720p_260412-Q2_K.gguf': 'Q2_K', 'umt5-xxl-encoder-Q4_K_M.gguf': 'Q4_K_M',
    'Wan2_2-TI2V-5B-Turbo-Q8_0.gguf': 'Q8_0', 'C:\\models\\x-Q3_K_S.gguf.part': 'Q3_K_S', 'my-model.gguf': null, 'Wan2.1_VAE.safetensors': null };
  for (const [n, q] of Object.entries(names)) assert.strictEqual(quantOf(n), q, n);
  for (const c of Object.values(CATALOG)) for (const q of Object.keys(c.sizes || {})) assert.strictEqual(quantOf(`m-${q}.gguf`), q);
}
