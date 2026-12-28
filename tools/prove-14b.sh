#!/bin/bash
# Steam Deck (Desktop Mode, Konsole): proves the 14B model on this machine, without the app.
#   bash prove-14b.sh start.png end.png "what happens"
# Downloads about 13.7 GB the first time and picks up where it stopped if interrupted.
# Optional: SIZE=832x480 FRAMES=33 bash prove-14b.sh ...
set -e
START=${1:?Give a start picture} END=${2:?Give an end picture}
PROMPT=${3:-The character moves smoothly from the first pose to the last pose. The camera stays still.}
SIZE=${SIZE:-480x288} FRAMES=${FRAMES:-17}
OLD=$HOME/tweenwave-14b # downloads from before the app was renamed
[ -d "$OLD" ] && [ ! -d "$HOME/wanwave-14b" ] && DIR=${DIR:-$OLD}
DIR=${DIR:-$HOME/wanwave-14b}; mkdir -p "$DIR/engine" "$DIR/models" "$DIR/out"
HF=https://huggingface.co; G=$HF/jayn7/WAN2.2-I2V_A14B-DISTILL-LIGHTX2V-4STEP-GGUF/resolve/main
HIGH=wan2.2_i2v_A14b_high_noise_lightx2v_4step_720p_260412-Q2_K.gguf
LOW=wan2.2_i2v_A14b_low_noise_lightx2v_4step_720p_260412-Q2_K.gguf
get() { # url file bytes
  [ "$(stat -c %s "$2" 2>/dev/null)" = "$3" ] && return
  echo "Downloading $(basename "$2")"; curl -L --fail --retry 5 -C - -o "$2" "$1"
}
if [ ! -x "$DIR/engine/sd-cli" ]; then
  curl -L --fail -o "$DIR/engine.zip" https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1352-400a530/sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64-vulkan.zip
  unzip -q -o "$DIR/engine.zip" -d "$DIR/engine"; chmod +x "$DIR/engine/sd-cli"
fi
get "$G/high_noise_260412/$HIGH" "$DIR/models/$HIGH" 5310798464
get "$G/low_noise_260412/$LOW" "$DIR/models/$LOW" 5310798464
get "$HF/city96/umt5-xxl-encoder-gguf/resolve/main/umt5-xxl-encoder-Q3_K_S.gguf" "$DIR/models/umt5-xxl-encoder-Q3_K_S.gguf" 2858489696
get "$HF/QuantStack/Wan2.2-I2V-A14B-GGUF/resolve/main/VAE/Wan2.1_VAE.safetensors" "$DIR/models/Wan2.1_VAE.safetensors" 253815318
get "https://github.com/madebyollin/taehv/raw/refs/heads/main/safetensors/taew2_1.safetensors" "$DIR/models/taew2_1.safetensors" 22642902

export LD_LIBRARY_PATH="$DIR/engine"
RUN="$DIR/out/$(date +%Y%m%d-%H%M%S)"; mkdir -p "$RUN"
"$DIR/engine/sd-cli" --list-devices 2>&1 | tee "$RUN/log.txt"
free_mb() { awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo; }
BEFORE=$(free_mb); echo "$BEFORE" > "$RUN/low.txt"
( while sleep 1; do n=$(free_mb); [ "$n" -lt "$(cat "$RUN/low.txt")" ] && echo "$n" > "$RUN/low.txt"; done ) & W=$!
trap 'kill $W 2>/dev/null' EXIT
T0=$(date +%s); set +e
"$DIR/engine/sd-cli" -M vid_gen \
  --high-noise-diffusion-model "$DIR/models/$HIGH" --diffusion-model "$DIR/models/$LOW" \
  --vae "$DIR/models/Wan2.1_VAE.safetensors" --tae "$DIR/models/taew2_1.safetensors" --t5xxl "$DIR/models/umt5-xxl-encoder-Q3_K_S.gguf" \
  --init-img "$START" --end-img "$END" \
  -p "$PROMPT Flat 2D hand-drawn animation, cel shading, clean line art, solid flat colors." \
  --cfg-scale 1 --sampling-method euler --steps 2 --high-noise-steps 2 --sigmas 1.0,0.9375,0.8333,0.625,0.0 \
  -W "${SIZE%x*}" -H "${SIZE#*x}" --video-frames "$FRAMES" --fps 16 -s 42 \
  --backend te=cpu --params-backend disk --disable-prefetch --vae-tiling --vae-tile-size 128x128 \
  --attn-type flash -v -o "$RUN/f_%04d.png" 2>&1 | tee -a "$RUN/log.txt"
CODE=${PIPESTATUS[0]}
{ echo "Exit code: $CODE (0 = worked)"; echo "Size: $SIZE, $FRAMES frames"
  echo "Time: $(( ($(date +%s)-T0)/60 )) min $(( ($(date +%s)-T0)%60 )) s"
  echo "Memory used at the peak: $(( BEFORE - $(cat "$RUN/low.txt") )) MB; lowest free: $(cat "$RUN/low.txt") MB"
} | tee "$RUN/result.txt"
echo "Frames and result.txt are in $RUN"
