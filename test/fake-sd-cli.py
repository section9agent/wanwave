#!/usr/bin/env python3
"""Stand-in for sd-cli used only for testing Wanwave's plumbing.
It speaks the same command line and progress format, but instead of Wan it
makes a simple blend between the start and end image (no AI)."""
import sys, os, time, math
from PIL import Image, ImageChops

args = sys.argv[1:]
def opt(name, default=None):
    return args[args.index(name) + 1] if name in args else default

if '--list-devices' in args:
    print('CPU\tFake test device'); sys.exit(0)

w, h = int(opt('-W', 832)), int(opt('-H', 480))
frames = int(opt('--video-frames', 33))
steps = int(opt('--steps', 4))
out = opt('-o')
start = Image.open(opt('-i')).convert('RGB').resize((w, h))
end_path = opt('--end-img')
end = Image.open(end_path).convert('RGB').resize((w, h)) if end_path else None
delay = float(os.environ.get('FAKE_STEP_DELAY', '0.15'))

print(f"[INFO ] loading from '{opt('--diffusion-model')}' --- fake")
def bars(n):
    for s in range(1, n + 1):
        time.sleep(delay)
        bar = '=' * int(30 * s / n)
        print(f"  |{bar:<30}| {s}/{n} - {delay:.2f}s/it", flush=True)

bars(4)  # the real engine shows the same bar while it reads the drawings
high = int(opt('--high-noise-steps', 0))
for n in ([high] if high else []) + [steps]:
    print('[I] sampling started: method=euler, steps=%d --- fake' % n, flush=True)
    bars(n)
if os.environ.get('FAKE_OOM'):
    print('ggml_vulkan: Device memory allocation of size 123 failed. ErrorOutOfDeviceMemory', flush=True)
    sys.exit(1)
print('[INFO ] decoding video --- fake', flush=True)
for i in range(frames):
    t = i / (frames - 1)
    e = t * t * (3 - 2 * t)
    if end is not None:
        # slide the start image a little while blending, so motion is visible
        a = ImageChops.offset(start, int(-w * 0.05 * e), 0)
        b = ImageChops.offset(end, int(w * 0.05 * (1 - e)), 0)
        img = Image.blend(a, b, e)
    else:
        z = 1 + 0.1 * e
        cw, ch = int(w / z), int(h / z)
        img = start.crop(((w - cw) // 2, (h - ch) // 2, (w - cw) // 2 + cw, (h - ch) // 2 + ch)).resize((w, h))
    img.save(out.replace('%04d', '%04d' % i))
print(f'[INFO ] {frames}/{frames} images saved --- fake', flush=True)
