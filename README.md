# Tweenwave — Wan 2.2 clip maker

Make one short video between two pictures with Wan 2.2 TI2V 5B, on your own
computer. You pick a start image, an end image, type what happens, and set how
many seconds it lasts (up to 15). Every clip saves as an MP4 plus the PNG frames,
so you can join clips later in any editor.

It runs Wan through **stable-diffusion.cpp** (MIT licence) with Vulkan, which works on
built-in Radeon graphics (your Vivobook's Vega 7) and on the Steam Deck. The engine
is already inside the app. The model files download once from the Setup tab.

## New in 1.0.3

- **Turbo step timing fixed.** Earlier versions let the engine space the 4 steps in a way Turbo
  wasn't trained for, which garbles the picture.
- **720p and 2 seconds are now the defaults.** The model was made for 1280x704. 360p often garbles.
- **2D animation** (on by default) tells the model to keep your flat, hand-drawn style.
- **Animate on twos** holds each drawing for 2 frames in the video.
- Pictures with see-through areas are put on white first.

## New in 1.0.2

- **Low-memory mode** (on by default, under Advanced). Each model is read from its file only
  while it's being used, instead of all of them staying in memory, and frames are turned into
  pictures a few at a time. It may be a little slower, and you could see a slight flicker where
  one batch of frames meets the next.
- An out-of-memory error now says how far it got and what to try for that stage.

## New in 1.0.1

- A download that fails now says why on the Setup tab and stays there, with **Try again**.
- Progress bars and **Pause** no longer vanish when another download finishes.
- **Make the clip** says in plain words which files are still needed, with an **Open Setup** button.
- The text reader, VAE and tiny decoder are picked up if they're already in the Models folder.

Coming from 1.0.0: close the old app, unzip the new one and run it. Files you already downloaded stay.

## Install

**Windows (Vivobook)**
1. Unzip `Tweenwave-1.0.3-win.zip` anywhere, for example `Documents\Tweenwave`.
2. Run `Tweenwave.exe`. Windows SmartScreen may warn because the app isn't signed:
   choose More info, then Run anyway.
3. If the engine check on Setup says the Visual C++ runtime is missing, install the free
   "Microsoft Visual C++ Redistributable 2015-2022 (x64)" from microsoft.com once. Most
   PCs that have games installed already have it.
4. Keep the AMD graphics driver up to date. The Vulkan support comes from it.

**Steam Deck (Desktop Mode)**
1. Copy `Tweenwave-1.0.3.AppImage` to the Deck (for example into `~/Applications`).
2. Right-click it, Properties, Permissions, tick "Is executable". Then double-click it.
3. Optional: in Steam, Add a Non-Steam Game, and pick the AppImage, to launch it from Game Mode.

## First run

1. Open **Setup**. Press **Check which graphics chip it sees**. It should list a Vulkan
   device (AMD Radeon Graphics on the laptop, AMD Custom GPU 0405 / Van Gogh on the Deck).
2. Press **Download** on each model file. The default choices come to about 8.5 GB:
   - Wan 2.2 TI2V 5B Turbo, Q4_K_M (about 3.4 GB) — 4 steps, the fast one
   - UMT5-XXL text reader, Q4_K_M (about 3.7 GB)
   - Wan 2.2 VAE (about 1.4 GB) and the TAEW 2.2 tiny decoder (tiny)
   The standard 25-step model is optional. Downloads can be paused and resumed.
   If you already have any of these files, use **Use a different file** instead.
3. Go to **Make a clip**. Drop in two pictures, type the prompt, set the seconds, press
   **Make the clip**.

## What to expect for time (please read)

The website you tried ran on big server graphics cards. Here it runs on built-in graphics that
share your normal memory, so it is much slower. Nothing here has been timed on a real run.

- **First test:** 1 second at 720p, Turbo, with a start and end drawing. This tells you your real
  speed, and the app uses it for its time guess after that.
- **Longer clips** take longer than in proportion, and **Standard** is about 6 times slower than
  Turbo.

## Hand-drawn animation: what helps

- Keep **2D animation** ticked, and describe one small, clear movement.
- Start and end drawings that are close to each other work far better than big pose changes.
- The model (Wan 2.2 5B) was not built to aim at an end image. If the ending ghosts or smears,
  try the same clip with the end image left empty to see the difference.
- If lines or colors look soft, try **Decoder: Full** under Advanced (slower, more memory).

## If it runs out of memory

Leave **Low-memory mode** on. The error says which stage it stopped at:

- **Reading your prompt and pictures:** close other programs, then set Text reader size to
  Small on Setup and download it.
- **Making the frames:** close other programs, make the clip shorter or choose 480p, set Max piece
  length to 3 s, then try the Small model size on Setup. Avoid 360p.
- **Turning frames into pictures:** make the clip shorter or choose 480p, use a 3 s piece length, and keep the Tiny decoder.

If it crashes some other way with Low-memory mode on, turn it off and send the engine log
from the clip folder.

## How long clips work

Wan 2.2 makes about 5 seconds in one go. For longer clips Tweenwave makes 5-second
pieces: each piece starts on the last frame of the one before, and only the last
piece aims at your end image. The pieces are joined with no repeated frames. You can
switch to "one piece" under the length setting, but that uses far more memory.

## Files

Each clip goes in `Videos/Tweenwave/<date>_<prompt>/` with `clip.mp4`, the PNG frames,
and `settings.json` (so **Use these settings** in My clips can repeat it). **Next clip
starts here** puts the last frame in as the start image of a new clip, for chains.

## Credits

stable-diffusion.cpp by leejet and contributors (MIT). Wan 2.2 by the Wan team (Apache 2.0).
Turbo GGUF by hum-ma, standard GGUF by QuantStack, UMT5 GGUF by city96, TAEHV by madebyollin.
