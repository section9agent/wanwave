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
