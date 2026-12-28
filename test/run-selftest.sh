#!/bin/bash
# Runs the real window with the stand-in engine. Usage: test/run-selftest.sh <outdir>
set -e
cd "$(dirname "$0")/.."; OUT=${1:?outdir}; U=$(mktemp -d); mkdir -p "$U/models" "$OUT"
chmod +x test/fake-sd-cli.py
for f in wan2.2_i2v_A14b_{high,low}_noise_lightx2v_4step_720p_260412-Q3_K_S.gguf umt5-xxl-encoder-Q3_K_S.gguf Wan2.1_VAE.safetensors taew2_1.safetensors; do echo fake > "$U/models/$f"; done
printf '{"modelsDir":"%s/models","outputDir":"%s/clips","enginePath":"%s/test/fake-sd-cli.py"}' "$U" "$U" "$PWD" > "$U/settings.json"
WANWAVE_SELFTEST=$OUT WANWAVE_USERDATA=$U FAKE_STEP_DELAY=${FAKE_STEP_DELAY:-0.6} timeout 100 xvfb-run -a -s "-screen 0 1400x1000x24" npx electron . --no-sandbox --disable-gpu > "$OUT/electron.log" 2>&1
cat "$OUT/selftest.log"; cp -r "$U/clips" "$OUT/"
