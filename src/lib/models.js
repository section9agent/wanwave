'use strict';
// Model files Wanwave needs, and where to get them.
// All of these are free, public downloads (Apache 2.0 or MIT). No account needed.

const HF = 'https://huggingface.co';

// kind: 'hf-pattern' looks the file up in the repo list by its quant tag.
// match: only files whose path fits this are considered (one repo holds many versions).
const REPO_14B = 'jayn7/WAN2.2-I2V_A14B-DISTILL-LIGHTX2V-4STEP-GGUF';
const QUANTS_14B = ['Q2_K', 'Q3_K_S', 'Q3_K_M', 'Q4_K_S', 'Q4_K_M', 'Q8_0'];
const SIZES_14B = { Q2_K: 5.31, Q3_K_S: 6.52, Q3_K_M: 7.19, Q4_K_S: 8.76, Q4_K_M: 9.66, Q8_0: 15.42 };

const CATALOG = {
  // Wan 2.2 14B is two models that take turns: the "high noise" half lays out the
  // motion, then the "low noise" half draws the detail. Both files are needed.
  high14: {
    label: 'Wan 2.2 14B, part 1 of 2 (motion)',
    repo: REPO_14B, kind: 'hf-pattern', match: /^high_noise_260412\//i,
    quants: QUANTS_14B, sizes: SIZES_14B, license: 'Apache 2.0'
  },
  low14: {
    label: 'Wan 2.2 14B, part 2 of 2 (detail)',
    repo: REPO_14B, kind: 'hf-pattern', match: /^low_noise_260412\//i,
    quants: QUANTS_14B, sizes: SIZES_14B, license: 'Apache 2.0'
  },
  vae21: {
    label: 'Wan 2.1 VAE (picture reader and full quality decoder for 14B)',
    repo: 'QuantStack/Wan2.2-I2V-A14B-GGUF', kind: 'hf-file',
    path: 'VAE/Wan2.1_VAE.safetensors', file: 'Wan2.1_VAE.safetensors',
    size: 0.25, license: 'Apache 2.0'
  },
  tae21: {
    label: 'TAEW 2.1 tiny decoder for 14B (many times faster, a bit softer)',
    kind: 'url',
    url: 'https://github.com/madebyollin/taehv/raw/refs/heads/main/safetensors/taew2_1.safetensors',
    file: 'taew2_1.safetensors', size: 0.02, license: 'MIT'
  },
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
    quants: ['Q3_K_S', 'Q3_K_M', 'Q4_K_M', 'Q8_0'],
    sizes: { Q3_K_S: 2.9, Q3_K_M: 3.1, Q4_K_M: 3.7, Q8_0: 6.0 },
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
  const files = (Array.isArray(list) ? list : []).filter(f => f.type === 'file' && /\.gguf$/i.test(f.path) && (!entry.match || entry.match.test(f.path)));
  const tag = quant.toLowerCase();
  const match = files.find(f => f.path.toLowerCase().endsWith(`${tag}.gguf`)) ||
    files.find(f => f.path.toLowerCase().includes(tag));
  if (!match) throw new Error(`Couldn't find a ${quant} file in ${entry.repo}`);
  const file = match.path.split('/').pop();
  return { url: fileUrl(entry.repo, match.path), file, size: match.size };
}

// Which files each model choice needs, and which size setting applies to a slot.
const NEEDS = {
  fourteen: ['high14', 'low14', 'textEncoder', 'vae21'],
  turbo: ['turbo', 'textEncoder', 'vae'],
  standard: ['standard', 'textEncoder', 'vae']
};
const quantSetting = key => key === 'textEncoder' ? 'teQuant' : key === 'high14' || key === 'low14' ? 'quant14' : 'quant';

// File names that are safe to recognise by sight. The two 5B models are left
// out on purpose: their names are too alike to tell apart reliably.
const LOCAL_NAMES = {
  high14: /^wan2\.2_i2v_A14b_high_noise_.*4step.*\.gguf$/i,
  low14: /^wan2\.2_i2v_A14b_low_noise_.*4step.*\.gguf$/i,
  vae21: /^wan[_-]?2\.1_vae\.safetensors$/i,
  textEncoder: /^umt5[-_]?xxl[-_]?encoder[-_].*\.gguf$/i,
  vae: /^wan2\.2_vae\.safetensors$/i,
  tae21: /^taew2_1\.safetensors$/i,
  tae: /^taew2_2\.safetensors$/i
};

// names: what's in the Models folder. Returns the file to use for this slot, or
// the half-finished download for it, or nothing.
function findLocal(key, names, quant) {
  const re = LOCAL_NAMES[key];
  if (!re) return {};
  const whole = names.filter(n => re.test(n)).sort();
  const tag = String(quant || '').toLowerCase();
  const exact = whole.find(n => /\.gguf$/i.test(n) && n.toLowerCase().endsWith(`${tag}.gguf`));
  // The 14B halves come in several sizes, so only the chosen size counts.
  const sized = key === 'high14' || key === 'low14';
  const file = exact || (sized ? undefined : whole[0]);
  if (file) return { file };
  const part = names.find(n => n.endsWith('.part') && re.test(n.slice(0, -5)) && (!sized || n.toLowerCase().endsWith(`${tag}.gguf.part`)));
  return part ? { part } : {};
}

// The size a model file really is, read from its name: "...-Q4_K_M.gguf" -> "Q4_K_M".
function quantOf(file) {
  const m = /(?:^|[-_.])(Q\d+(?:_K)?(?:_[SML]|_0|_1)?|F16|BF16|FP16)\.gguf(?:\.part)?$/i.exec(String(file || ''));
  return m ? m[1].toUpperCase() : null;
}

module.exports = { quantOf, CATALOG, resolveHf, fileUrl, findLocal, NEEDS, quantSetting };
