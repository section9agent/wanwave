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

## Where the app is: v1.3.0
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

## Size (changed in 1.3.0)
- Up to 1.2.0 every picture was cropped to 5:3, 3:5 or 1:1 (4:3 lost 20-27%) and the video was the model's small size.
- Now "Match start image" (matchSize in plan.js) picks the multiple of 16 (5B: 32) closest to the picture's own
  proportions with about the chosen size's pixels. The whole picture goes in, squeezed by a few percent at most,
  and resizeFrame in main.js brings the finished frames to the picture's own size (even numbers, 4096 / 9 MP cap).
  Pieces and engine files stay at the model's size. The fixed shapes still crop, and the screen says how much.
- An end image with another shape is cropped to the start image's shape, with a warning.

## What makes it follow the prompt (measured, 14B Q3_K_S, guidance 1, one drawing, one seed)
How far the head rises for "jumps high into the air with both feet off the ground":
- No end drawing, 1 s: 34 px. "Turns around and walks away to the left" walked out of frame. It listens.
- End drawing 1 s away: 0 px (480x288) and 1 px (400x240), straight to the last pose. The words end in the air, the
  drawing stands on the ground, and the drawing wins. Same second, words that end where the drawing does:
  "..., then lands and waves" 32 px, "... Then it moves smoothly into the final pose." 41 px (43 with "and stops"),
  all land. So buildArgs adds that sentence (ENDS) for the part that has the end drawing. After a list with times
  it does no harm: "0-1 seconds: jumps... 1-2 seconds: lands and waves..." plus the "and stops" one kept its times.
  Then the finished app, start to finish, with that plain "jumps high..." sentence and 1 s (7 min 16 s on 4 cores): 41 px,
  a star jump, in the air 0.25-0.6 s, lands and ends on the drawing. Flaw: the lowering arm smudges around 0.9 s.
- End drawing 2 s away, "..., then lands and waves": 41 px, lands, reaches the pose, in the right order.
- The same 2 s with times in brackets, "(0:00-0:08) ... (0:08-0:10) ...": 1 px, the jump is gone. The engine reads
  brackets as volume (common.cpp and util.cpp, parse_prompt_attention): "0:08-0" at 10x. The same text with the
  brackets escaped: 41 px again. plainText() in plan.js escapes them.
- It can keep time inside one part: "0-1 seconds: ... stands completely still. 1-2 seconds: ... jumps" began to
  move two frames after the 1 second mark.
- But every part starts its own clock at zero, and up to 1.1.2 every part got the whole list. Now readTimings reads
  the times, chooseCuts cuts where a movement starts, and planTimed gives each part its own stretch, counted from 0.
- The app's own code with the real model, start to finish (400x240, 49 frames in parts of 17 + 33, end drawing, tiny
  decoder, 25 min on 4 cores): "0-1s: stands completely still. 1-2s: jumps high into the air... 2-3s: lands... and
  waves" came out in that order and on time. 0 px of movement in the first second, a small crouch at 1.1 s, in the air
  1.4-1.8 s, hand up from 2.1 s. Nothing jumps at the join. Flaws: one eye is off for two frames after the landing,
  and the sky ends about 5% darker than drawn. That was just before ENDS went in; the motion half of the second part
  was run again with it. The old way of splitting was not run for comparison.
- Long clip WITHOUT times, the app's own code, real model, both halves: "The girl sits down on the floor. Then she
  covers her face with both hands. Then she stands up and waves.", 3 s in 3 parts of 17 frames, 288x384, same seed.
  1.2.0 gave every part the whole text: she sat, covered, stood and waved in the first 1 s, then did it over, twice.
  1.3.0 (spreadMoves in plan.js): sits, covers her face, stands up and waves, once, in order. Flaw: her dress turns
  into a top and skirt while she sits, and stays that way, since each part starts from the last frame it was given.
- 14B learned from 16 fps video, 5B from 24. In a 24 fps clip the times are converted to the model's own seconds
  (planTimed, pace). That follows from how they were trained. It hasn't been rendered.
- The engine's text reader has no line break in its word list, so each one becomes an unknown word (its own code
  says "TODO: nmt-nfkc"). The original turns it into a space, and so does plainText().
- A second drawing (girl, cat on a chair, 288x384, 17 frames, no end drawing, motion half only, seed 42), plain
  sentences without times. Guidance 1: "sits down on the floor and covers her face" yes; "turns her head to look at
  the cat and points at it" yes; "the cat jumps off the chair and runs out of the picture to the right" NO, the cat
  dissolves on the chair. Guidance 3.5 on the first step only: the cat does leave the chair, but to the left, the
  pointing is much the same, and the sitting girl's skin turns green. So it stays off.
  Without the added style sentence the sitting came out much the same.
- `guidance_schedule` counts steps separately in each half, so guidance can't be raised for the motion half alone
  from the command line. The engine's script mode (`-M dgl`) can do it.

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
test/ (plan.test.js; run-selftest.sh drives the window with a fake engine), tools/ (proof scripts).
In plan.js, timings go findTimes / findRelative / readLengths -> readTimings -> layBeats -> chooseCuts -> planTimed. People
write times in dozens of ways, so every misreading that gets fixed also gets a line in plan.test.js. `npm install`, `npm test`, `npm start`, `npm run dist:win|dist:linux`.
Not in the repo: node_modules, and the engine, which belongs in engine/win and engine/linux (stable-diffusion.cpp
Vulkan release builds; 1.0.x used master-1254-25168e5, 1.1.0 uses master-1352-400a530). The Windows engine needs the VC++ 2015-2022 x64 runtime.

## Writing style
Plain English about what is happening and why.
