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
// Match start image: the picture's own proportions, saved at its own size, about the chosen number of pixels
for (const [w, h] of [[1920, 1080], [1600, 1200], [1200, 1600], [2480, 3508], [1080, 2340], [1280, 1024], [1000, 1100], [2048, 858], [300, 200], [90, 60], [500, 500]])
  for (const tier of ['draft', '360p', '480p', '720p']) for (const step of [16, 32]) {
    const s = p.pickSize(tier, 'auto', w, h, step), [bw, bh] = p.SIZES[tier].landscape, id = `${w}x${h} ${tier} ${step}: ${JSON.stringify(s)}`;
    assert.ok(s.width % step === 0 && s.height % step === 0, id);
    assert.ok(Math.abs(Math.log(s.width / s.height / (w / h))) < 0.04, id);
    assert.ok(s.width * s.height > bw * bh * 0.7 && s.width * s.height < bw * bh * 1.06, id);
    assert.deepStrictEqual([s.outWidth, s.outHeight], [w, h], id);
  }
assert.deepStrictEqual([p.pickSize('draft', 'auto', 1001, 777)].map(s => [s.outWidth, s.outHeight]), [[1000, 776]], 'video needs even sizes');
{ const s = p.pickSize('draft', 'auto', 6000, 4000); assert.ok(s.outWidth <= 4096 && s.outWidth % 2 === 0 && s.outHeight % 2 === 0); }
assert.deepStrictEqual(p.coverCrop(1600, 1200, 1600, 1210, 0.02), { x: 0, y: 0, width: 1600, height: 1200 }, 'nearly the same shape: whole picture');
assert.ok(p.coverCrop(1920, 1080, 1600, 1200, 0.02).width < 1920, 'another shape is still cropped, not squashed');
assert.strictEqual(p.tierOf(352, 640), '360p'); assert.strictEqual(p.tierOf(1, 1), null);
assert.deepStrictEqual(p.pickSize('480p', 'landscape', 1000, 1000), { width: 832, height: 480, shape: 'landscape', outWidth: 832, outHeight: 480 });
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
}
// Brackets in a prompt are volume knobs to the engine, so they go over as plain text
assert.strictEqual(p.plainText('(0:05-0:10) she says \u201chi\u201d\n\n[loud] BREAK c:\\a'), '\\(0:05-0:10\\) she says "hi" \\[loud\\] break c:\\\\a');
const said = o => { const a = p.buildArgs({ diffusionModel: 'm', vae: 'v', textEncoder: 't', startImage: 's', width: 1, height: 1, frames: 5, fps: 16, steps: 4, cfg: 1, seed: 1, outputPattern: 'o', ...o }); return a[a.indexOf('-p') + 1]; };
assert.strictEqual(said({ prompt: '(0:03-0:05) she\njumps' }), '\\(0:03-0:05\\) she jumps');
assert.ok(said({ prompt: 'she jumps', animation: true }).startsWith('she jumps. Flat 2D'));

// Timings in the prompt: the many ways people write them
const beats = t => { const r = p.readTimings(t); return r && r.beats.map(b => `${b.from}-${b.to === null ? '' : b.to} ${b.text}`); };
const three = ['0-3 She waves.', '3-5 She turns.', '5-10 She jumps.'];
for (const t of [
  '0-3s: she waves. 3-5s: she turns. 5-10s: she jumps.',
  '(0:00-0:03) she waves. (0:03-0:05) she turns. (0:05-0:10) she jumps.',
  '0:00 \u2013 0:03 she waves\n0:03 \u2013 0:05 she turns\n0:05 \u2013 0:10 she jumps',
  '[0-3 sec] she waves, [3-5 sec] she turns, [5-10 sec] she jumps',
  'From 0 to 3 seconds she waves, then from 3 to 5 seconds she turns, and from 5 to 10 seconds she jumps',
  'seconds 0-3: she waves; seconds 3-5: she turns; seconds 5-10: she jumps',
  'she waves (0-3s), then she turns (3-5s), then she jumps (5-10s)',
  '0-3: she waves 3-5: she turns 5-10: she jumps',
  '- 0s-3s: she waves\n- 3s-5s: she turns\n- 5s-10s: she jumps'
]) assert.deepStrictEqual(beats(t), three, t);
assert.deepStrictEqual(beats('She waves. At 3 seconds she jumps.'), ['0-3 She waves.', '3- She jumps.']);
assert.deepStrictEqual(beats('at the 3 second mark, she jumps'), ['3- She jumps.']);
assert.deepStrictEqual(beats('(at 0 seconds: she waves) (at 2.5 seconds: she jumps)'), ['0- She waves.', '2.5- She jumps.']);
assert.strictEqual(p.readTimings('A girl in red. 0-2s: she waves. 2-4s: she jumps.').always, 'A girl in red.');
assert.strictEqual(p.readTimings('0-2s: she waves\n2-4s: she jumps\nThe camera stays still').always, 'The camera stays still.');
// Lengths of time, counts, clock times and shapes are not spots on the clip's clock
for (const t of ['', 'she jumps', 'The fox turns its head for 2 seconds while the leaves fall', 'she jumps for joy', 'the next 3 birds fly', 'a 3 second pause, then 2 birds fly 2-3 feet up',
  '1. she waves 2. she jumps', 'a 16:9 video, 24 fps, he waves at 1:05 pm', 'she holds up 2-3 fingers', 'the year 1984', '0:03 she jumps, 0:01 she waves']) assert.strictEqual(p.readTimings(t), null, t);

// The way people say it out loud
const told = (t, s = 10) => { const r = p.readTimings(t, s); return r && r.beats.map(b => `${b.from}-${b.to === null ? '' : b.to} ${b.text}`); };
assert.deepStrictEqual(told('For the first 2 seconds she waves. In the next three seconds she turns. In the last 2 seconds she jumps.'), ['0-2 She waves.', '2-5 She turns.', '8-10 She jumps.']);
assert.deepStrictEqual(told('She waves for two seconds, then jumps for 1 second, then sits down for 3 seconds'), ['0-2 She waves.', '2-3 She jumps.', '3-6 She sits down.']);
assert.deepStrictEqual(told('she waits for 2 seconds then jumps'), ['0-2 She waits.', '2- She jumps.']);
assert.deepStrictEqual(told('The little fox waits for half a second before running off.'), ['0-0.5 The little fox waits.', '0.5- The little fox is running off.']);
assert.deepStrictEqual(told('For 2 seconds she waves, then for 3 seconds she jumps'), ['0-2 She waves.', '2-5 She jumps.']);
assert.deepStrictEqual(told('She waves. 3 seconds later she jumps. After another 2 seconds she sits.'), ['0-3 She waves.', '3- She jumps.', '5- She sits.']);
assert.deepStrictEqual(told('from two to four seconds she jumps'), ['2-4 She jumps.']);

// Other ways people write the same thing
const read = (t, sec, fps) => { const r = p.readTimings(t, sec, fps); return r && [...r.beats.map(b => `${b.from}-${b.to === null ? '' : b.to} ${b.text}`), ...(r.always ? [`all ${r.always}`] : [])]; };
const waveJump = ['0-2 She waves.', '2-4 She jumps.'];
for (const t of ['She waves (0-2s), then she jumps (2-4s).', '[0s-2s] she waves [2s-4s] she jumps', '00:00 - 00:02 | she waves\n00:02 - 00:04 | she jumps',
  '1. she waves (2 seconds) 2. she jumps (2 seconds)', 'She waves (2 seconds), then she jumps (2s).', 'First she waves for 2 seconds. Then she jumps for 2 seconds.',
  'Frames 1-32: she waves. Frames 33-64: she jumps.']) assert.deepStrictEqual(read(t), waveJump, t);
assert.deepStrictEqual(read('Frames 1-48: she waves. At frame 49 she jumps.', 4, 24), ['0-2 She waves.', '2- She jumps.'], 'frames count at the clip\'s own speed');
assert.deepStrictEqual(read('0:00 she waves 0:02 she jumps'), ['0- She waves.', '2- She jumps.']);
assert.deepStrictEqual(read('[2s] she blinks [4s] she smiles'), ['2- She blinks.', '4- She smiles.']);
assert.deepStrictEqual(read('She waves (0-2s), then jumps (2-4s). The camera stays still.'), [...waveJump.slice(0, 1), '2-4 Jumps.', 'all The camera stays still.'].map(x => x.replace('Jumps', 'She jumps')), 'words first, times after');
assert.deepStrictEqual(read('She waves (0-2s), then jumps.'), ['0-2 She waves.', '2- She jumps.']);
assert.deepStrictEqual(read('She waves (0-2s) and jumps (2-4s) while the camera stays still.'), [...waveJump, 'all The camera stays still.']);
for (const t of ['The camera stays still.', 'No camera movement.', 'Static camera.', 'She smiles the whole time.', "The background doesn't change.", 'Flat 2D style.'])
  assert.deepStrictEqual(read(`0-2s: she waves. 2-4s: she jumps. ${t}`), [...waveJump, `all ${t}`]);
assert.deepStrictEqual(read('0-2s: she waves. 2-4s: she jumps. The camera zooms in.'), ['0-2 She waves.', '2-4 She jumps. The camera zooms in.'], 'a camera move belongs to its own time');
for (const t of ['She fills the frame 2 times', 'the camera frames 2 birds', 'She has 2 cats and 3 dogs. They run for 5 minutes.', 'a 16:9 shot at 1:05 pm']) assert.strictEqual(read(t), null, t);

// Storyboard and chatbot styles
for (const [text, want] of [
  ['**0\u20132 seconds:** She looks down.\n**2\u20135 seconds:** She slowly lifts her head.\n\n**Style:** flat 2D, static camera.', ['0-2 She looks down.', '2-5 She slowly lifts her head.', 'all Style: flat 2D, static camera.']],
  ['0:00 - 0:03 - it walks in\n0:03 - 0:05 - it looks around\n0:05 - 0:10 - it sits down', ['0-3 It walks in.', '3-5 It looks around.', '5-10 It sits down.']],
  ['In the first second she blinks, then at the 3 second mark her head turns.', ['0-1 She blinks.', '3- Her head turns.']],
  ['She blinks twice (0.5s-1.5s), tilts her head (2s-3s), and smiles (4s).', ['0.5-1.5 She blinks twice.', '2-3 She tilts her head.', '4- She smiles.']],
  ['Between 2 and 4 seconds the hat falls off. After 4 seconds she looks at the hat.', ['2-4 The hat falls off.', '4- She looks at the hat.']],
  ['By the 2-second mark, she has turned around. At 4s, she runs off.', ['2- She has turned around.', '4- She runs off.']],
  ['0-2s she waves / 2-4s she jumps', waveJump], ['From second 0 to second 2 she waves. From second 2 to second 4 she jumps.', waveJump],
  ['(2 sec) she waves (2 sec) she jumps', waveJump], ['Starting at 0 seconds she waves. Starting at 2 seconds she jumps.', ['0- She waves.', '2- She jumps.']],
  ['She waves. 2 seconds in, she jumps.', ['0-2 She waves.', '2- She jumps.']], ['She waves until the 2 second mark, then jumps.', ['0-2 She waves.', '2- She jumps.']],
  ['2 seconds: she waves. 3 seconds: she jumps. 2 seconds: she sits.', ['0-2 She waves.', '2-5 She jumps.', '5-7 She sits.']],
  ['1s: she waves. 2s: she jumps.', ['1- She waves.', '2- She jumps.']], ['5s clip, she waves', null], ['12 fps, she waves', null], ['She counts 1, 2, 3 and jumps.', null],
  ['She waves 3 times in 2 seconds and then nods.', null], ['a 3-second loop of a cat', null], ['between 2 and 4 birds fly past', null],
]) assert.deepStrictEqual(read(text), want, text);

// Who does it is carried over, but only onto things somebody does
for (const [said, asked] of [['jumps', 'She jumps.'], ['jumps high into the air', 'She jumps high into the air.'], ['turns slowly to the left', 'She turns slowly to the left.'], ['raising her arm', 'She is raising her arm.'],
  ['leaves fall around her', 'Leaves fall around her.'], ['eyes slowly close', 'Eyes slowly close.'], ['cats run past', 'Cats run past.'], ['lightning strikes', 'Lightning strikes.'], ['the cat jumps', 'The cat jumps.']])
  assert.strictEqual(p.readTimings(`0-2s: she waves. 2-4s: ${said}.`).beats[1].text, asked);
assert.strictEqual(p.readTimings('0-2s: a girl with glasses waves. 2-4s: jumps.').beats[1].text, 'Jumps.', 'not "A girl with jumps"');
assert.strictEqual(p.readTimings('0-2s: the red fox slowly turns around. 2-4s: jumps.').beats[1].text, 'The red fox jumps.');
assert.deepStrictEqual(read('Shot 1 (0-2s): she waves. Shot 2 (2-4s): she jumps.'), waveJump, 'labels are not drawn');
assert.deepStrictEqual(read('A girl in red.\nTimeline:\n0-2s: she waves\n2-4s: she jumps'), [...waveJump, 'all A girl in red.']);

// Laying them out: fewest parts, cut where a movement starts, clock restarted in each part
const lay = (prompt, seconds, more) => p.planClip({ prompt, seconds, fps: 16, longMode: 'auto', maxPieceFrames: 49, ...more });
const parts = c => c.pieces.map(x => `${x.from / 16}-${x.to / 16} ${x.prompt}`);
assert.deepStrictEqual(parts(lay('0-3s: she waves. 3-5s: she turns. 5-10s: she jumps.', 10)), ['0-3 She waves.', '3-5 She turns.', '5-7.5 She jumps.', '7.5-10 She jumps.'], 'too long for one part');
assert.deepStrictEqual(parts(lay('0-1s: she crouches. 1-2s: she jumps. 2-3s: she lands. 3-5s: she waves.', 5)),
  ['0-2 0-1 seconds: She crouches. 1-2 seconds: She jumps.', '2-5 0-1 seconds: She lands. 1-3 seconds: She waves.'], 'short ones share a part, and of two equally good cuts the last part gets the longer half');
assert.deepStrictEqual(parts(lay('0-2s: she waves. 2-4s: she jumps. 4-5s: she lands. 5-6s: she sits.', 6)).map(x => x.split(' ')[0]), ['0-2', '2-4', '4-6'], 'never cut inside a movement that fits');
assert.deepStrictEqual(parts(lay('0-2s: she waves. 2-4s: she jumps.', 4, { longMode: 'single' })), ['0-4 0-2 seconds: She waves. 2-4 seconds: She jumps.'], 'in one go');
assert.deepStrictEqual(parts(lay('At 1 second she jumps.', 3)), ['0-3 0-1 seconds: Everything holds still. 1-3 seconds: She jumps.']);
assert.deepStrictEqual(parts(lay('0-2s: she waves. 2-4s: she jumps.', 1.5)), ['0-1.5 She waves.'], 'clip shorter than its timings');
assert.deepStrictEqual(parts(lay('0-0.1s: she blinks. 0.1-2s: she jumps.', 2)), ['0-2 0-0.25 seconds: She blinks. 0.25-2 seconds: She jumps.'], 'nothing written gets lost');
assert.deepStrictEqual(parts(lay('0-1s: she waves. 1.5-3s: she jumps.', 3)), ['0-3 0-1.5 seconds: She waves. 1.5-3 seconds: She jumps.'], 'small gap');
assert.deepStrictEqual(parts(lay('she waves and jumps', 6)).map(x => x.replace(/^\S+ /, '')), ['she waves and jumps', 'she waves and jumps'], 'no timings: as before');
assert.deepStrictEqual(parts(lay('0-1s: she waves. 1-2s: she jumps.', 2, { fps: 24, quality: 'fourteen' })).map(x => x.replace(/^\S+ /, '')), ['0-1.5 seconds: She waves. 1.5-3 seconds: She jumps.'], '14B counts 16 frames to a second, even in a 24 fps clip');
assert.deepStrictEqual(parts(lay('0-1s: she waves. 1-2s: she jumps.', 2, { quality: 'fourteen' })), ['0-2 0-1 seconds: She waves. 1-2 seconds: She jumps.']);
assert.deepStrictEqual(lay('Frame 0-16: she waves. Frame 16-32: she jumps.', 2).beats.map(b => `${b.from}-${b.to} ${b.text}`), ['0-16 She waves.', '16-32 She jumps.'], 'counting from frame 0 works too');
// The end drawing
assert.deepStrictEqual(lay('0-2s: she jumps.', 3, { endImage: 'e.png' }).beats.map(b => b.text), ['She jumps.', p.LAND], 'leftover time lands on the end drawing');
assert.deepStrictEqual(lay('She waves. At 2 seconds she jumps.', 5, { endImage: 'e.png' }).beats.map(b => `${b.from / 16}-${b.to / 16} ${b.text}`), ['0-2 She waves.', '2-4 She jumps.', `4-5 ${p.LAND}`], 'open ending makes room to land');
assert.deepStrictEqual(lay('0-2s: she waves. 2-4s: she jumps.', 4, { endImage: 'e.png' }).beats.map(b => b.text), ['She waves.', 'She jumps.'], 'timings given to the end are kept as written');
// What goes to every part
assert.deepStrictEqual(parts(lay('A girl in red. 0-3s: she waves. 3-6s: she jumps. The camera stays still.', 6)), ['0-3 A girl in red. The camera stays still. She waves.', '3-6 A girl in red. The camera stays still. She jumps.']);
assert.strictEqual(p.readTimings('0-3s: she waves. 3-6s: the camera zooms in.').always, '', 'a movement of the camera is a movement');
for (let s = 0.5; s <= 15; s += 0.25) for (const max of [49, 81]) for (const fps of [16, 24]) for (const endImage of ['', 'e.png']) {
  const c = lay('0-1.3s: a. 1.3-1.9s: b. 4-9s: c. at 12s: d.', s, { fps, maxPieceFrames: max, endImage });
  assert.strictEqual(c.pieces.reduce((n, x, i) => n + x.frames - (i ? 1 : 0), 0), c.total, `covers the clip: ${s}/${max}/${fps}`);
  c.beats.forEach((b, i) => assert.ok(b.to > b.from && b.from === (i ? c.beats[i - 1].to : 0), 'no gaps'));
  assert.strictEqual(c.beats[c.beats.length - 1].to, c.total - 1);
  c.pieces.forEach((x, i) => {
    assert.strictEqual((x.frames - 1) % 4, 0); assert.ok(x.frames <= max); assert.strictEqual(x.index, i);
    assert.ok(c.pieces.length === 1 || x.frames >= 17, `no part too short: ${s}/${max}/${fps} ${x.frames}`);
  });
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
  // The part with the end drawing is told to end there, or the drawing overrules the words
  const say = o => at(p.buildArgs({ ...base, ...o }), '-p');
  assert.equal(say({ prompt: 'she jumps', animation: true }), `she jumps. ${p.ENDS} ${p.ANIMATION_STYLE}`);
  assert.equal(say({ prompt: 'She jumps!' }), `She jumps! ${p.ENDS}`);
  assert.equal(say({ prompt: 'she jumps', endImage: null }), 'she jumps', 'no end drawing, so nothing to land on');
  assert.equal(say({ prompt: 'she jumps', highNoiseModel: null }), 'she jumps', '5B does not aim at the end drawing');
  assert.equal(say({ prompt: `0-1 seconds: She jumps. 1-2 seconds: ${p.LAND}` }), `0-1 seconds: She jumps. 1-2 seconds: ${p.LAND}`, 'saying it once is enough');
  assert.equal(say({ prompt: ' ' }), '', 'two drawings and no words');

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

// Long clips without times: the movements are spread over the parts, in order
{
  const parts = (prompt, seconds = 10.5, more = {}) => p.planClip({ prompt, seconds, fps: 16, longMode: 'auto', maxPieceFrames: 49, quality: 'fourteen', ...more });
  const a = parts('She sits down. She covers her face with both hands. Then she stands up and waves.');
  assert.ok(a.timing.spread && a.pieces.length === 4);
  assert.strictEqual(a.pieces[0].prompt, 'She sits down.');
  assert.strictEqual(a.pieces[3].prompt, 'She stands up and waves.');
  assert.strictEqual(a.pieces.reduce((n, q, i) => n + q.frames - (i ? 1 : 0), 0), a.total);
  const b = parts('The girl has blue hair. She turns to the cat, then points at it, and then laughs. The camera stays still.');
  assert.ok(b.pieces.every(q => q.prompt.startsWith('The girl has blue hair. The camera stays still.')));
  assert.ok(b.pieces[3].prompt.endsWith('She laughs.'));
  const c = parts('The character is standing in a room. The character slowly raises the sword and then swings it.');
  assert.ok(c.pieces[0].prompt.includes('standing') && !c.pieces[3].prompt.includes('standing'));
  assert.ok(/^The character .*swings it\.$/i.test(c.pieces[3].prompt), c.pieces[3].prompt);
  for (const one of ['The cat jumps off the chair and runs away.', 'A girl walks through the rain', '', 'Hair.', '...'])
    assert.ok(parts(one).timing === null && parts(one).pieces.every(q => q.prompt === one), one);
  // One part: the model gets the text as written
  assert.strictEqual(parts('She sits. Then she waves.', 2).timing, null);
  assert.ok(!parts('0-5s: She sits. 5-10s: She waves.').timing.spread);
  console.log('untimed long clip tests passed');
}
