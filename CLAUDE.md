# Wanwave: handoff

Called Tweenwave up to 1.1.0. src/lib/rename.js keeps using the old settings, model and clip folders if they exist.

Electron desktop app. Two drawings in (first and last frame) plus a prompt, one short clip out.
Main use: hand-drawn, flat 2D animation. Everything must run offline once the models are downloaded.

## The goal now
Match this free online demo, which the owner confirmed is the right look, but offline:
https://huggingface.co/spaces/r3gm/wan2-2-fp8da-aoti-preview2

What its public code shows (constants.py and app.py, read December 2026):
- Wan 2.2 I2V A14B (the 14B model), two transformers: high noise, then low noise.
- Defaults on the page: **6 steps, guidance 1 and 1, flow shift 3.0, UniPC**, 16 fps, longest side 832.
- The checkpoint is picked at random at each restart from TestOrganizationPleaseIgnore's
  "WAMU ... WAN2.2_I2V_LIGHTNING" merges (about six; no licence or notes on them). So there is no single
  exact file to match. They are 14B with a few-step speed-up merged in, which is what we use too.

## Where the app is: v1.1.2
- 14B with first + last drawing is a model choice and the default. 5B Turbo and Standard are still there.
- Files: jayn7/WAN2.2-I2V_A14B-DISTILL-LIGHTX2V-4STEP-GGUF, folders high_noise_260412 and low_noise_260412
  (lightx2v's 4-step models, Apache 2.0). No LoRAs needed. Wan **2.1** VAE and taew2_1, not the 2.2 ones.
- Engine: stable-diffusion.cpp master-1352-400a530 release builds.

## What was proven, and how (cloud machine, 4 cores, no graphics card, Q2_K)
- First + last drawing works and keeps flat, outlined art. It draws real in-between poses, not a cross-fade.
  Fast-moving lines smudge a little at 480x288.
- 480x288, 17 frames, on the processor: 9 min 40 s (about 130 s a step), 5.8 GB peak.
- 832x480, 17 frames, on the processor: 37 min 38 s (about 520 s a step), 6.5 GB peak. Outlines are clearly cleaner.
- The tiny 256x160, 5-frame test on Vulkan (software-only device) matches the processor's frames, about 37 dB. 7.1 GB peak.
- The app itself (from source, Linux) made a 1 second 480x288 clip with the real model: 10 min 20 s, on the processor.
- Q2_K vs Q3_K_S vs Q4_K_S, same clip and seed, 480x288x17: last frame vs the drawing 25.5 / 28.1 / 29.4 dB,
  peak 5.8 / 7.0 / 9.2 GB on the processor, similar speed. Q2_K is visibly blotchy. Don't recommend it for flat art.
- It does run on the owner's Windows laptop (they rendered a 10.5 s clip at 352x640, Q2_K, 4 pieces). Not timed yet.
- NOT timed on the target Vivobook or Deck. tools/prove-14b.ps1 and tools/prove-14b.sh do that in one command.

## Traps already found
- `--disable-prefetch` is needed. Without it the engine reads the second half early: about 10 GB peak.
- Tiny decoder + `--temporal-tiling` makes the colours jump part-way (beige to near white at frame 12 of 17).
  Use small tiles over the whole clip instead: `--vae-tile-size 128x128`. Also a third of the memory.
- Step points are passed as `--sigmas 1,0.9375,0.8333,0.625,0` with 2 + 2 steps (plan.js, schedule14).
- 9 frames (half a second) mangles big movements and dulls the colours. 17 frames is fine.
- 256x160 looks awful on every backend. Don't judge the model below 480x288.
- The engine prints step-like bars while reading pictures and decoding (plan.js, trackRun sorts them out).

## Hardware
- Asus Vivobook M1603Q: Ryzen 5 5600H, Vega 7 built-in graphics, about 12 GB shared memory, no Thunderbolt.
- Steam Deck: 16 GB shared memory, SteamOS. Possibly the better bet of the two.
- No NVIDIA card.
- 14B will be much slower than 5B: at 832x480 it handles more picture patches with a bigger model. Measure, don't guess.

## Next
1. Get result.txt from the Vivobook and the Deck.
2. Compare Q3/Q4 with the demo, using real hand-drawn art.
3. If both machines are too slow, keep the app and let it send jobs to a stronger PC on the home network.

## Code map
main.js (windows, jobs), preload.js, src/lib/{plan,engine,models,download}.js, src/renderer/ (screens, MP4 encoding),
test/ (plan.test.js; run-selftest.sh drives the window with a fake engine), tools/ (proof scripts). `npm install`, `npm test`, `npm start`, `npm run dist:win|dist:linux`.
Not in the repo: node_modules, and the engine, which belongs in engine/win and engine/linux (stable-diffusion.cpp
Vulkan release builds; 1.0.x used master-1254-25168e5, 1.1.0 uses master-1352-400a530). The Windows engine needs the VC++ 2015-2022 x64 runtime.

## Writing style
Plain English about what is happening and why.
