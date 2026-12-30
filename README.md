# Wanwave: Wan 2.2 clip maker

Give it a first drawing, a last drawing and a sentence about what happens. It draws the
frames in between, on your own computer, offline once the model files are downloaded.

It runs Wan 2.2 through **stable-diffusion.cpp** (MIT licence) with Vulkan, which covers
built-in Radeon graphics (such as the Vega 7) and the Steam Deck.

## New in 1.3.0

- **The clip keeps your picture's shape and size.** Before, every picture was cropped to one of three fixed
  shapes. A 4:3 drawing lost a fifth to a quarter of itself, and the video came out small. Now nothing is cut off,
  and a 1600x1200 drawing gives a 1600x1200 video. The model still draws smaller than that (that's what the Size
  choice is for) and the result is scaled up, so fine lines are softer than in your original. The line under
  the length slider shows both sizes.
- **It says so when something does get cut off**: a fixed shape, or an end image with another shape than the start.
- **Long clips without times follow the order you wrote.** A clip made in parts gave every part your whole
  prompt, so each one began the story again. Now the movements are spread over the clip, and you see how.
- **Use these settings** on My clips brings back the size and shape too.

## New in 1.2.0

- **Times in the prompt work.** Write `0-2s: she waves. 2-4s: she jumps.` A longer clip is made in parts, and
  before this every part was handed the whole prompt. Each part starts its own clock at zero, so all of them
  were told to begin the list from the top, which gives the later movements little chance. Now each part is
  told only what happens in its own stretch of the clip.
- **Brackets are safe.** To the engine, `(0:05-0:10)` meant "say 0:05-0 ten times louder than everything
  else". In a test, that wiped out a jump completely. Now brackets are just brackets, and line breaks no
  longer turn into a junk word.
- **The end drawing no longer overrules your words.** "Jumps high into the air" with an end drawing that stands
  on the ground gave no jump at all, just the arm moving to its last pose. Now the app adds one sentence for the
  model, "Then it moves smoothly into the final pose." Same drawings, same second: it jumps and lands.
- **It shows how it read your times** under the prompt box, before you spend an hour rendering.

## New in 1.1.2

- **Setup shows the model size you really have.** Before, the menu could say Q8 while the app
  still used Q2 files. Now it says so, and gives you a button to download the size you chose.
- **Q3_K_S is the new default 14B size.** Same speed as Q2_K, about 1.2 GB more memory, and far cleaner
  flat colours and outlines. Q4_K_S is cleaner again, and needs about 3.4 GB more than Q2_K.
- **A warning when a clip will be split into pieces**, because each piece copies the flaws of the last.
- **New name: Wanwave.** It was Tweenwave. If you used the old app, Wanwave keeps using its folders
  (settings, models and clips), so nothing downloads twice. Don't delete the folders named Tweenwave
  in your app data and Videos. The old app itself can go.

## New in 1.1.0

- **The 14B model, with first and last drawing.** This is the same model family as the online
  demo. It aims at your last drawing, which the 5B model never properly did. It's the default now.
- **It takes 4 steps**, on the exact timing it was trained for.
- **Draft 288p** size, for quick tests that still look right with 14B.
- **Progress is honest now.** Before, "Step 1 of 4" could show while it was still reading your pictures.
- Newer engine (master-1352), with fixes for low memory and AMD graphics.
- 5B Turbo and Standard are still there, marked "old". Files you already downloaded still work.

Coming from 1.0.x: close the old app, unzip the new one, open Setup and download the new files.

## Install

**Windows (Vivobook)**
1. Unzip `Wanwave-1.3.0-win.zip` anywhere, for example `Documents\Wanwave`.
2. Run `Wanwave.exe`. Windows SmartScreen may warn because the app isn't signed:
   choose More info, then Run anyway.
3. If the engine check on Setup says the Visual C++ runtime is missing, install the free
   "Microsoft Visual C++ Redistributable 2015-2022 (x64)" from microsoft.com once. Most
   PCs that have games installed already have it.
4. Keep the AMD graphics driver up to date. The Vulkan support comes from it.

**Steam Deck (Desktop Mode)**
1. Copy `Wanwave-1.3.0.AppImage` to the Deck (for example into `~/Applications`).
2. Right-click it, Properties, Permissions, tick "Is executable". Then double-click it.
3. Optional: in Steam, Add a Non-Steam Game, and pick the AppImage, to launch it from Game Mode.

## First run

1. Open **Setup**. Press **Check which graphics chip it sees**. It should list a Vulkan device.
2. Press **Download** on the files marked "Needed for 14B", plus the text reader. About 16 GB:
   - Wan 2.2 14B part 1 and part 2, Q3_K_S (6.5 GB each). They work in turns, so both are needed.
   - Text reader (2.9 GB), Wan 2.1 VAE (0.25 GB) and the small TAEW 2.1 decoder.
3. Go to **Make a clip**. Keep 14B, Draft 288p and 1 second for the first go.

## What has been measured, and what hasn't

Tested on a 4-core cloud computer with no graphics card, 480x288, 1 second, smallest 14B files (Q2_K):
9 min 40 s, and 5.8 GB of memory at the peak. At 832x480 it took 37 min 38 s and 6.5 GB, with
clearly cleaner outlines. **It has not been timed on the Vivobook or the Deck.**
Your first clip tells you, and the app bases its time guesses on it after that.

- Twice the length or twice the picture area takes more than twice as long.
- Close browsers and games first. On the Vivobook, memory is tight.

## Writing a prompt it follows

Measured with one drawing and one seed, so take it as good advice and not a promise.

- **Say what you'd see**, not what it means: "her shoulders drop and she looks at the floor", not "she's sad".
- **Say how it gets to your end drawing**: "she jumps, then lands and waves". The app adds a general sentence about
  ending in the final pose, but you know how she gets there and it doesn't.
- **Short clips follow the words best.** One or two movements in 1 to 3 seconds, made in one part.
- **Give each movement at least a second.**
- **Write the times in** when it matters what happens when: `0-2s: she raises one arm above her head. 2-4s: she
  turns to the left.` `(0:00-0:02)`, `at 3 seconds`, `for the first 2 seconds`, `2 seconds later` and
  `frames 1-32` work too. Check the box under the prompt to see how it was read.
  A real test: `0-1s: The character stands completely still. 1-2s: The character jumps high into the air with both
  feet off the ground. 2-3s: The character lands on the ground and waves with one hand, smiling.` It stood still for
  exactly one second, was in the air from about 1.4 to 1.8 seconds, and raised its hand from 2.1 seconds.
- **Put what's true for the whole clip first**, or on its own line at the end: `The camera stays still.`
- How fast a movement goes inside its time is up to the model. For exact poses at exact times, make short
  clips between your own drawings.
- The negative prompt does nothing while Guidance is 1, which is what the 4-step model is made for.

## Hand-drawn animation: what helps

- Keep **2D animation** ticked, and describe one clear movement.
- Don't go under 1 second with 14B. Big movements come out mangled, and the colours go dull.
- Fast-moving lines can smudge for a frame or two. Try a larger size
  (480p), or a bigger 14B size on Setup if you have the memory.
- **Decoder: Tiny** is many times faster and very close. **Full** is slower and truest to the lines.

## If it runs out of memory

Leave **Low-memory mode** on, and follow the list in the error message. It says how far it got.
If it still fails, send the engine log from the clip folder.

## How long clips work

Wan 2.2 makes about 5 seconds in one go. For longer clips Wanwave makes 5-second
pieces: each piece starts on the last frame of the one before, and only the last
piece aims at your end image. If the prompt has times in it, the pieces are cut where a movement starts,
and each one is told only what happens in its own stretch. The pieces are joined with no repeated
frames. You can switch to "one piece" under the length setting, but that uses far more memory.

## Files

Each clip goes in `Videos/Wanwave/<date>_<prompt>/` with `clip.mp4`, the PNG frames,
and `settings.json` (so **Use these settings** in My clips can repeat it). **Next clip
starts here** puts the last frame in as the start image of a new clip, for chains.

## Credits

stable-diffusion.cpp by leejet and contributors (MIT). Wan 2.2 by the Wan team (Apache 2.0).
4-step 14B by lightx2v (Apache 2.0), GGUF by jayn7. Turbo GGUF by hum-ma, standard GGUF by QuantStack, UMT5 GGUF by city96, TAEHV by madebyollin.
