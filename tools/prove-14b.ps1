# Windows (Vivobook): proves the 14B model on this machine, without the app.
#   powershell -ExecutionPolicy Bypass -File prove-14b.ps1 start.png end.png "what happens"
# Downloads about 13.7 GB the first time and picks up where it stopped if interrupted.
param([Parameter(Mandatory)][string]$Start, [Parameter(Mandatory)][string]$End,
  [string]$Prompt = 'The character moves smoothly from the first pose to the last pose. The camera stays still.',
  [int]$Width = 480, [int]$Height = 288, [int]$Frames = 17, [string]$Dir = "$env:USERPROFILE\wanwave-14b")
$old = "$env:USERPROFILE\tweenwave-14b"  # downloads from before the app was renamed
if (-not $PSBoundParameters.ContainsKey('Dir') -and (Test-Path $old) -and -not (Test-Path $Dir)) { $Dir = $old }
$Start = (Resolve-Path $Start).Path; $End = (Resolve-Path $End).Path
$eng = "$Dir\engine"; $mod = "$Dir\models"
New-Item -ItemType Directory -Force $eng, $mod, "$Dir\out" | Out-Null
$hf = 'https://huggingface.co'; $g = "$hf/jayn7/WAN2.2-I2V_A14B-DISTILL-LIGHTX2V-4STEP-GGUF/resolve/main"
$high = 'wan2.2_i2v_A14b_high_noise_lightx2v_4step_720p_260412-Q2_K.gguf'
$low = 'wan2.2_i2v_A14b_low_noise_lightx2v_4step_720p_260412-Q2_K.gguf'
function Get-Model($url, $file, $bytes) {
  if ((Test-Path $file) -and (Get-Item $file).Length -eq $bytes) { return }
  Write-Host "Downloading $(Split-Path $file -Leaf)"
  curl.exe -L --fail --retry 5 -C - -o $file $url
  if ($LASTEXITCODE) { throw "Download failed. Run this again to carry on where it stopped." }
}
if (-not (Test-Path "$eng\sd-cli.exe")) {
  curl.exe -L --fail -o "$Dir\engine.zip" https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1352-400a530/sd-master-400a530-bin-win-vulkan-x64.zip
  if ($LASTEXITCODE) { throw 'Engine download failed.' }
  Expand-Archive -Force "$Dir\engine.zip" $eng
}
Get-Model "$g/high_noise_260412/$high" "$mod\$high" 5310798464
Get-Model "$g/low_noise_260412/$low" "$mod\$low" 5310798464
Get-Model "$hf/city96/umt5-xxl-encoder-gguf/resolve/main/umt5-xxl-encoder-Q3_K_S.gguf" "$mod\umt5-xxl-encoder-Q3_K_S.gguf" 2858489696
Get-Model "$hf/QuantStack/Wan2.2-I2V-A14B-GGUF/resolve/main/VAE/Wan2.1_VAE.safetensors" "$mod\Wan2.1_VAE.safetensors" 253815318
Get-Model "https://github.com/madebyollin/taehv/raw/refs/heads/main/safetensors/taew2_1.safetensors" "$mod\taew2_1.safetensors" 22642902

$run = "$Dir\out\$(Get-Date -Format yyyyMMdd-HHmmss)"; New-Item -ItemType Directory -Force $run | Out-Null
& "$eng\sd-cli.exe" --list-devices
function Free-MB { [int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024) }
$before = Free-MB; $lowest = $before
$style = 'Flat 2D hand-drawn animation, cel shading, clean line art, solid flat colors.'
$q = { param($s) '"' + ($s -replace '"', "'") + '"' }
$a = @('-M vid_gen', '--high-noise-diffusion-model', (& $q "$mod\$high"), '--diffusion-model', (& $q "$mod\$low"),
  '--vae', (& $q "$mod\Wan2.1_VAE.safetensors"), '--tae', (& $q "$mod\taew2_1.safetensors"), '--t5xxl', (& $q "$mod\umt5-xxl-encoder-Q3_K_S.gguf"),
  '--init-img', (& $q $Start), '--end-img', (& $q $End), '-p', (& $q "$Prompt $style"),
  '--cfg-scale 1 --sampling-method euler --steps 2 --high-noise-steps 2 --sigmas 1.0,0.9375,0.8333,0.625,0.0',
  "-W $Width -H $Height --video-frames $Frames --fps 16 -s 42",
  '--backend te=cpu --params-backend disk --disable-prefetch --vae-tiling --vae-tile-size 128x128 --attn-type flash -v',
  '-o', (& $q "$run\f_%04d.png")) -join ' '
$t0 = Get-Date
$p = Start-Process "$eng\sd-cli.exe" $a -NoNewWindow -PassThru -RedirectStandardOutput "$run\log.txt" -RedirectStandardError "$run\log-errors.txt"
$null = $p.Handle  # keeps the exit code readable afterwards
Write-Host "Working. This is slow on built-in graphics. Live log: $run\log.txt"
while (-not $p.HasExited) {
  Start-Sleep 2; $lowest = [Math]::Min($lowest, (Free-MB))
  Write-Host -NoNewline ("`r{0:hh\:mm\:ss} passed, {1} MB free " -f ((Get-Date) - $t0), (Free-MB))
}
$p.WaitForExit()
@("", "Exit code: $($p.ExitCode) (0 = worked)", "Size: ${Width}x$Height, $Frames frames",
  ("Time: {0:hh\:mm\:ss}" -f ((Get-Date) - $t0)),
  "Memory used at the peak: $($before - $lowest) MB; lowest free: $lowest MB") | Tee-Object "$run\result.txt"
Write-Host "Frames and result.txt are in $run"
