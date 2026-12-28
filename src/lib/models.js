'use strict';
// Model files Tweenwave needs, and where to get them.
// All of these are free, public downloads (Apache 2.0 or MIT). No account needed.

const HF = 'https://huggingface.co';

// kind: 'hf-pattern' looks the file up in the repo list by its quant tag.
const CATALOG = {
  turbo: {
    label: 'Wan 2.2 TI2V 5B Turbo (4 steps, fast)',
    repo: 'hum-ma/Wan2.2-TI2V-5B-Turbo-GGUF',
    kind: 'hf-pattern',
    quants: ['Q3_K_M', 'Q4_K_M', 'Q5_K_M', 'Q8_0'],
    sizes: { Q3_K_M: 2.55, Q4_K_M: 3.44, Q5_K_M: 3.82, Q8_0: 5.4 },
    license: 'Apache 2.0'
  },
  standard: {
    label: 'Wan 2.2 TI2V 5B (25 steps, slower, sharper)',
    repo: 'QuantStack/Wan2.2-TI2V-5B-GGUF',
    kind: 'hf-pattern',
    quants: ['Q3_K_M', 'Q4_K_M', 'Q5_K_M', 'Q8_0'],
    sizes: { Q3_K_M: 2.6, Q4_K_M: 3.4, Q5_K_M: 3.8, Q8_0: 5.4 },
    license: 'Apache 2.0'
  },
  textEncoder: {
    label: 'UMT5-XXL text reader',
    repo: 'city96/umt5-xxl-encoder-gguf',
    kind: 'hf-pattern',
    quants: ['Q3_K_M', 'Q4_K_M', 'Q8_0'],
    sizes: { Q3_K_M: 3.1, Q4_K_M: 3.7, Q8_0: 6.0 },
    license: 'Apache 2.0'
  },
  vae: {
    label: 'Wan 2.2 VAE (full quality picture decoder)',
    repo: 'Comfy-Org/Wan_2.2_ComfyUI_Repackaged',
    kind: 'hf-file',
    path: 'split_files/vae/wan2.2_vae.safetensors',
    file: 'wan2.2_vae.safetensors',
    size: 1.4,
    license: 'Apache 2.0'
  },
  tae: {
    label: 'TAEW 2.2 tiny decoder (fast, low memory, a bit softer)',
    kind: 'url',
    url: 'https://github.com/madebyollin/taehv/raw/refs/heads/main/safetensors/taew2_2.safetensors',
    file: 'taew2_2.safetensors',
    size: 0.02,
    license: 'MIT'
  }
};

function fileUrl(repo, path) {
  return `${HF}/${repo}/resolve/main/${path.split('/').map(encodeURIComponent).join('/')}?download=true`;
}

// Find the file in a Hugging Face repo whose name ends with the quant tag.
async function resolveHf(entry, quant, getJson) {
  if (entry.kind === 'hf-file') return { url: fileUrl(entry.repo, entry.path), file: entry.file };
  if (entry.kind === 'url') return { url: entry.url, file: entry.file };
  const list = await getJson(`${HF}/api/models/${entry.repo}/tree/main?recursive=true`);
  const files = (Array.isArray(list) ? list : []).filter(f => f.type === 'file' && /\.gguf$/i.test(f.path));
  const tag = quant.toLowerCase();
  const match = files.find(f => f.path.toLowerCase().endsWith(`${tag}.gguf`)) ||
    files.find(f => f.path.toLowerCase().includes(tag));
  if (!match) throw new Error(`Couldn't find a ${quant} file in ${entry.repo}`);
  const file = match.path.split('/').pop();
  return { url: fileUrl(entry.repo, match.path), file, size: match.size };
}

// File names that are safe to recognise by sight. The two Wan models are left
// out on purpose: their names are too alike to tell apart reliably.
const LOCAL_NAMES = {
  textEncoder: /^umt5[-_]?xxl[-_]?encoder[-_].*\.gguf$/i,
  vae: /^wan2\.2_vae\.safetensors$/i,
  tae: /^taew2_2\.safetensors$/i
};

// names: what's in the Models folder. Returns the file to use for this slot, or
// the half-finished download for it, or nothing.
function findLocal(key, names, quant) {
  const re = LOCAL_NAMES[key];
  if (!re) return {};
  const whole = names.filter(n => re.test(n)).sort();
  const tag = String(quant || '').toLowerCase();
  const file = whole.find(n => key === 'textEncoder' && n.toLowerCase().endsWith(`${tag}.gguf`)) || whole[0];
  if (file) return { file };
  const part = names.find(n => n.endsWith('.part') && re.test(n.slice(0, -5)));
  return part ? { part } : {};
}

module.exports = { CATALOG, resolveHf, fileUrl, findLocal };
