// Turns a list of frames into an MP4 (H.264) with Chromium's built-in encoder.
// Falls back to WebM (VP9) if this computer can't encode H.264.
import * as MP4 from '../../node_modules/mp4-muxer/build/mp4-muxer.mjs';
import * as WEBM from '../../node_modules/webm-muxer/build/webm-muxer.mjs';

async function pickCodec(width, height, fps, bitrate) {
  const tries = [
    { kind: 'mp4', codec: 'avc1.640028', mux: 'avc' },
    { kind: 'mp4', codec: 'avc1.4d0028', mux: 'avc' },
    { kind: 'mp4', codec: 'avc1.42e028', mux: 'avc' },
    { kind: 'mp4', codec: 'avc1.640033', mux: 'avc' }, // the ones above stop at 1920×1080
    { kind: 'mp4', codec: 'avc1.420033', mux: 'avc' },
    { kind: 'webm', codec: 'vp09.00.51.08', mux: 'V_VP9' },
    { kind: 'webm', codec: 'vp8', mux: 'V_VP8' }
  ];
  for (const t of tries) {
    const cfg = { codec: t.codec, width, height, bitrate, framerate: fps, latencyMode: 'quality' };
    if (t.kind === 'mp4') cfg.avc = { format: 'avc' };
    // The software encoder is the one whose quality was measured (about 41 dB at
    // 480p). A graphics chip's own encoder can be a lot rougher.
    for (const hardwareAcceleration of ['prefer-software', 'no-preference']) {
      try {
        const r = await VideoEncoder.isConfigSupported({ ...cfg, hardwareAcceleration });
        if (r.supported) return { ...t, cfg: { ...cfg, hardwareAcceleration } };
      } catch (_) { /* try the next one */ }
    }
  }
  throw new Error("This computer can't encode video here. The PNG frames are still saved in the clip folder.");
}

// getFrame(i) must return something drawable (ImageBitmap or canvas).
export async function encodeVideo({ count, width, height, fps, getFrame, onProgress, bitrate }) {
  const rate = bitrate || Math.min(60e6, Math.round(width * height * fps * 0.6)); // generous, so editing later stays clean
  const pick = await pickCodec(width, height, fps, rate);
  let muxer;
  let target;
  if (pick.kind === 'mp4') {
    target = new MP4.ArrayBufferTarget();
    muxer = new MP4.Muxer({ target, video: { codec: 'avc', width, height, frameRate: fps }, fastStart: 'in-memory' });
  } else {
    target = new WEBM.ArrayBufferTarget();
    muxer = new WEBM.Muxer({ target, video: { codec: pick.mux, width, height, frameRate: fps } });
  }
  let failure = null;
  const enc = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: e => { failure = e; }
  });
  enc.configure(pick.cfg);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const dur = 1e6 / fps;
  for (let i = 0; i < count; i++) {
    if (failure) throw failure;
    const img = await getFrame(i);
    ctx.drawImage(img, 0, 0, width, height);
    if (img.close) img.close();
    const vf = new VideoFrame(canvas, { timestamp: Math.round(i * dur), duration: Math.round(dur) });
    enc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
    vf.close();
    while (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 5));
    if (onProgress && i % 4 === 0) onProgress(i + 1, count);
  }
  await enc.flush();
  if (failure) throw failure;
  enc.close();
  muxer.finalize();
  onProgress && onProgress(count, count);
  return { bytes: new Uint8Array(target.buffer), ext: pick.kind, codec: pick.codec };
}

export async function bitmapFromBytes(bytes) {
  const blob = new Blob([bytes], { type: 'image/png' });
  return createImageBitmap(blob);
}
