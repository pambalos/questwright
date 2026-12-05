/**
 * Local image models: what can be installed, and the runtime that runs them
 * (stable-diffusion.cpp). Shared by the settings page and the server. Every
 * download is a public, ungated file; sizes are checked after download.
 */

export interface LocalFile {
  /** What the file is to the runtime: it decides the command-line flag. */
  role: 'model' | 'diffusion' | 'vae' | 'clip_l' | 'clip_g' | 't5xxl' | 'llm';
  url: string;
  /** Name on disk, inside the model's folder. */
  name: string;
  bytes: number;
}

export interface LocalModel {
  id: string;
  name: string;
  family: string;
  blurb: string;
  /** Which of the app's art styles it does best, best first. */
  goodAt: string[];
  license: string;
  commercial: boolean;
  /** Roughly the graphics memory it wants, in GB. */
  vram: number;
  /** Billions of parameters in the part that runs every step (the diffusion model), for speed estimates. */
  paramsB: number;
  files: LocalFile[];
  defaults: { steps: number; cfg: number; sampler: string; width: number; height: number; scheduler?: string };
  /** Extra runtime flags it needs. */
  extraArgs?: string[];
  /** Reads only a short prompt well (CLIP text encoders). */
  shortPrompt: boolean;
  /** How an earlier painting steers a new one: as a reference to edit from, or as the starting image. */
  reference: 'edit' | 'img2img';
  negative?: string;
}

export interface RuntimeBuild {
  id: 'cuda' | 'vulkan' | 'cpu' | 'metal';
  label: string;
  /** The system and processor it runs on. */
  platform: 'win32' | 'darwin';
  arch: 'x64' | 'arm64';
  url: string;
  bytes: number;
  /** Extra archives unpacked into the same folder (e.g. CUDA runtime libraries). */
  extras?: { url: string; bytes: number }[];
}

/** The builds of a runtime that run on this system and processor. */
export const buildsFor = (builds: RuntimeBuild[], platform: string, arch: string) => builds.filter((b) => b.platform === platform && b.arch === arch);

const REL = 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-959-d637cfb';
const hf = (repo: string, file: string) => `https://huggingface.co/${repo}/resolve/main/${file}`;

export const RUNTIME = {
  name: 'stable-diffusion.cpp',
  version: 'master-959',
  /** The executable, without .exe. */
  bin: 'sd-cli',
  builds: [
    {
      id: 'cuda',
      label: 'NVIDIA (CUDA)',
      platform: 'win32',
      arch: 'x64',
      url: `${REL}/sd-master-d637cfb-bin-win-cuda12-x64.zip`,
      bytes: 338_008_962,
      extras: [{ url: `${REL}/cudart-sd-bin-win-cu12-x64.zip`, bytes: 563_452_046 }],
    },
    { id: 'vulkan', label: 'Any graphics card (Vulkan)', platform: 'win32', arch: 'x64', url: `${REL}/sd-master-d637cfb-bin-win-vulkan-x64.zip`, bytes: 30_139_117 },
    { id: 'cpu', label: 'Processor only (slow)', platform: 'win32', arch: 'x64', url: `${REL}/sd-master-d637cfb-bin-win-cpu-x64.zip`, bytes: 17_558_769 },
    { id: 'metal', label: 'Apple silicon (Metal)', platform: 'darwin', arch: 'arm64', url: `${REL}/sd-master-d637cfb-bin-Darwin-macOS-26.6.2-arm64.zip`, bytes: 35_183_593 },
  ] as RuntimeBuild[],
};

/* Shared component files: models that use the same file share one copy on disk. */
const FLUX_AE: LocalFile = { role: 'vae', url: hf('Comfy-Org/z_image_turbo', 'split_files/vae/ae.safetensors'), name: 'ae.safetensors', bytes: 335_304_388 };
const T5_Q8: LocalFile = { role: 't5xxl', url: hf('city96/t5-v1_1-xxl-encoder-gguf', 't5-v1_1-xxl-encoder-Q8_0.gguf'), name: 't5-v1_1-xxl-encoder-Q8_0.gguf', bytes: 5_061_584_064 };
const NEGATIVE = 'text, watermark, signature, logo, frame, border, blurry, lowres, deformed hands, extra limbs, jpeg artifacts';

export const LOCAL_MODELS: LocalModel[] = [
  {
    id: 'z-image-turbo',
    name: 'Z-Image Turbo',
    family: '6B · Tongyi',
    blurb: 'The best all-rounder for 8 GB cards: sharp, detailed and fast (8 steps). Leans realistic, so the painted styles suit it best.',
    goodAt: ['painted', 'grim', 'watercolor'],
    license: 'Apache 2.0',
    commercial: true,
    vram: 8,
    paramsB: 6,
    files: [
      { role: 'diffusion', url: hf('leejet/Z-Image-Turbo-GGUF', 'z_image_turbo-Q4_K.gguf'), name: 'z_image_turbo-Q4_K.gguf', bytes: 3_864_250_304 },
      FLUX_AE,
      { role: 'llm', url: hf('unsloth/Qwen3-4B-Instruct-2507-GGUF', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'), name: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf', bytes: 2_497_281_120 },
    ],
    defaults: { steps: 8, cfg: 1, sampler: 'euler', width: 1024, height: 1024 },
    extraArgs: ['--diffusion-fa', '--offload-to-cpu'],
    shortPrompt: false,
    reference: 'img2img',
  },
  {
    id: 'flux2-klein-4b',
    name: 'FLUX.2 klein',
    family: '4B · Black Forest Labs',
    blurb: 'Small and quick (4 steps), and the best local model at keeping a character the same: it repaints from their approved portrait.',
    goodAt: ['painted', 'anime', 'ink'],
    license: 'Apache 2.0',
    commercial: true,
    vram: 7,
    paramsB: 4,
    files: [
      { role: 'diffusion', url: hf('leejet/FLUX.2-klein-4B-GGUF', 'flux-2-klein-4b-Q8_0.gguf'), name: 'flux-2-klein-4b-Q8_0.gguf', bytes: 4_300_629_440 },
      { role: 'vae', url: hf('Comfy-Org/flux2-klein-4B', 'split_files/vae/flux2-vae.safetensors'), name: 'flux2-vae.safetensors', bytes: 336_211_292 },
      { role: 'llm', url: hf('unsloth/Qwen3-4B-GGUF', 'Qwen3-4B-Q4_K_M.gguf'), name: 'Qwen3-4B-Q4_K_M.gguf', bytes: 2_497_281_312 },
    ],
    defaults: { steps: 4, cfg: 1, sampler: 'euler', width: 1024, height: 1024 },
    extraArgs: ['--diffusion-fa', '--offload-to-cpu'],
    shortPrompt: false,
    reference: 'edit',
  },
  {
    id: 'dreamshaper-xl-lightning',
    name: 'DreamShaper XL Lightning',
    family: 'SDXL fine-tune',
    blurb: 'A favourite for fantasy illustration: rich colour, strong character art, one file. Reads short prompts only.',
    goodAt: ['painted', 'anime', 'cartoon', 'grim'],
    license: 'OpenRAIL++',
    commercial: true,
    vram: 7,
    paramsB: 2.6,
    files: [{ role: 'model', url: hf('Lykon/dreamshaper-xl-lightning', 'DreamShaperXL_Lightning.safetensors'), name: 'DreamShaperXL_Lightning.safetensors', bytes: 6_939_220_250 }],
    defaults: { steps: 6, cfg: 2, sampler: 'dpm++2m', scheduler: 'karras', width: 832, height: 1216 },
    negative: NEGATIVE,
    shortPrompt: true,
    reference: 'img2img',
  },
  {
    id: 'chroma1-hd',
    name: 'Chroma1-HD',
    family: '8.9B · FLUX-based',
    blurb: 'Wide artistic range with real negative prompts: good at ink, watercolour and moody oils. Slower (26 steps).',
    goodAt: ['ink', 'watercolor', 'painted', 'grim'],
    license: 'Apache 2.0',
    commercial: true,
    vram: 8,
    paramsB: 8.9,
    files: [{ role: 'diffusion', url: hf('silveroxides/Chroma-GGUF', 'Chroma1-HD/Chroma1-HD-Q4_0.gguf'), name: 'Chroma1-HD-Q4_0.gguf', bytes: 5_432_053_920 }, FLUX_AE, T5_Q8],
    defaults: { steps: 26, cfg: 4, sampler: 'euler', width: 1024, height: 1024 },
    extraArgs: ['--model-args', 'chroma_use_dit_mask=false', '--clip-on-cpu', '--diffusion-fa'],
    negative: NEGATIVE,
    shortPrompt: false,
    reference: 'img2img',
  },
  {
    id: 'flux1-schnell',
    name: 'FLUX.1 schnell',
    family: '12B · Black Forest Labs',
    blurb: 'The classic open FLUX: clean composition and good anatomy in 4 steps. Bigger download; shares its text encoder with Chroma.',
    goodAt: ['painted', 'cartoon', 'anime'],
    license: 'Apache 2.0',
    commercial: true,
    vram: 8,
    paramsB: 12,
    files: [
      { role: 'diffusion', url: hf('leejet/FLUX.1-schnell-gguf', 'flux1-schnell-q4_k.gguf'), name: 'flux1-schnell-q4_k.gguf', bytes: 6_884_606_880 },
      FLUX_AE,
      { role: 'clip_l', url: hf('comfyanonymous/flux_text_encoders', 'clip_l.safetensors'), name: 'clip_l.safetensors', bytes: 246_144_152 },
      T5_Q8,
    ],
    defaults: { steps: 4, cfg: 1, sampler: 'euler', width: 1024, height: 1024 },
    extraArgs: ['--clip-on-cpu', '--diffusion-fa'],
    shortPrompt: false,
    reference: 'img2img',
  },
  {
    id: 'qwen-image',
    name: 'Qwen-Image',
    family: '20B · Qwen',
    blurb: 'The strongest open model here, with excellent detail across every style. Needs a 16 GB card, or a lot of patience.',
    goodAt: ['painted', 'ink', 'watercolor', 'anime', 'cartoon', 'grim'],
    license: 'Apache 2.0',
    commercial: true,
    vram: 16,
    paramsB: 20,
    files: [
      { role: 'diffusion', url: hf('QuantStack/Qwen-Image-GGUF', 'Qwen_Image-Q4_K_M.gguf'), name: 'Qwen_Image-Q4_K_M.gguf', bytes: 13_065_746_976 },
      { role: 'vae', url: hf('Comfy-Org/Qwen-Image_ComfyUI', 'split_files/vae/qwen_image_vae.safetensors'), name: 'qwen_image_vae.safetensors', bytes: 253_806_246 },
      { role: 'llm', url: hf('mradermacher/Qwen2.5-VL-7B-Instruct-GGUF', 'Qwen2.5-VL-7B-Instruct.Q4_K_M.gguf'), name: 'Qwen2.5-VL-7B-Instruct.Q4_K_M.gguf', bytes: 4_683_072_512 },
    ],
    defaults: { steps: 20, cfg: 2.5, sampler: 'euler', width: 1024, height: 1024 },
    extraArgs: ['--flow-shift', '3', '--offload-to-cpu', '--diffusion-fa'],
    shortPrompt: false,
    reference: 'img2img',
  },
];

export const localModel = (id: string | undefined) => LOCAL_MODELS.find((m) => m.id === id);
export const modelBytes = (m: LocalModel) => m.files.reduce((n, f) => n + f.bytes, 0);
export const gb = (bytes: number) => (bytes < 1024 ** 3 ? `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB` : `${(bytes / 1024 ** 3).toFixed(bytes > 10 * 1024 ** 3 ? 0 : 1)} GB`);

/* ---------- local text models (llama.cpp) ---------- */

/**
 * Language models that read the book on this computer instead of Claude.
 * All are public, ungated GGUF files, Apache 2.0.
 */
export interface LocalTextModel {
  id: string;
  name: string;
  family: string;
  blurb: string;
  license: string;
  file: LocalFile;
  /** Billions of parameters, all of them, and those used for each token (less for a mixture of experts). */
  paramsB: number;
  activeB: number;
  /** Mixture of experts: its experts can sit in RAM while the rest runs on the graphics card, and stay quick. */
  moe: boolean;
  /** Memory the context takes, in KB per token (only the full-attention layers grow with it). */
  kvKB: number;
  /** How well it reads a book, 1 to 5: Claude would be a 5. */
  quality: number;
}

const LLAMA_REL = 'https://github.com/ggml-org/llama.cpp/releases/download/b12140';

export const TEXT_RUNTIME = {
  name: 'llama.cpp',
  version: 'b12140',
  /** The executable, without .exe. */
  bin: 'llama-server',
  builds: [
    {
      id: 'cuda',
      label: 'NVIDIA (CUDA)',
      platform: 'win32',
      arch: 'x64',
      url: `${LLAMA_REL}/llama-b12140-bin-win-cuda-12.4-x64.zip`,
      bytes: 288_917_712,
      extras: [{ url: `${LLAMA_REL}/cudart-llama-bin-win-cuda-12.4-x64.zip`, bytes: 391_443_627 }],
    },
    { id: 'vulkan', label: 'Any graphics card (Vulkan)', platform: 'win32', arch: 'x64', url: `${LLAMA_REL}/llama-b12140-bin-win-vulkan-x64.zip`, bytes: 37_680_858 },
    { id: 'cpu', label: 'Processor only', platform: 'win32', arch: 'x64', url: `${LLAMA_REL}/llama-b12140-bin-win-cpu-x64.zip`, bytes: 24_731_062 },
    { id: 'metal', label: 'Apple silicon (Metal)', platform: 'darwin', arch: 'arm64', url: `${LLAMA_REL}/llama-b12140-bin-macos-arm64.tar.gz`, bytes: 16_670_863 },
    { id: 'cpu', label: 'Intel Mac (processor only)', platform: 'darwin', arch: 'x64', url: `${LLAMA_REL}/llama-b12140-bin-macos-x64.tar.gz`, bytes: 12_409_314 },
  ] as RuntimeBuild[],
};

/** The context the server is started with, in tokens: room for a batch of paragraphs, the AI's memory and the answer. */
export const TEXT_CONTEXT = 32768;

const llm = (repo: string, name: string, bytes: number): LocalFile => ({ role: 'llm', url: hf(repo, name), name, bytes });

export const LOCAL_TEXT_MODELS: LocalTextModel[] = [
  {
    id: 'qwen3.5-4b',
    name: 'Qwen3.5 4B',
    family: '4B · Qwen',
    blurb: 'Small and quick, runs on almost anything. Good for codex entries, cards and painting briefs; misses more than the bigger models when reading.',
    license: 'Apache 2.0',
    file: llm('unsloth/Qwen3.5-4B-GGUF', 'Qwen3.5-4B-Q4_K_M.gguf', 2_740_937_888),
    paramsB: 4.2,
    activeB: 4.2,
    moe: false,
    kvKB: 32,
    quality: 2,
  },
  {
    id: 'qwen3.5-9b',
    name: 'Qwen3.5 9B',
    family: '9B · Qwen',
    blurb: 'The best fit for an 8 GB graphics card: a careful reader that keeps to the rules of the format.',
    license: 'Apache 2.0',
    file: llm('unsloth/Qwen3.5-9B-GGUF', 'Qwen3.5-9B-Q4_K_M.gguf', 5_680_522_464),
    paramsB: 9,
    activeB: 9,
    moe: false,
    kvKB: 32,
    quality: 3,
  },
  {
    id: 'gemma-4-12b',
    name: 'Gemma 4 12B',
    family: '12B · Google',
    blurb: 'Strong at prose: good codex entries and summaries in the book’s own voice. Wants a 10–12 GB card to be quick.',
    license: 'Apache 2.0',
    file: llm('unsloth/gemma-4-12b-it-GGUF', 'gemma-4-12b-it-Q4_K_M.gguf', 7_121_861_440),
    paramsB: 11.9,
    activeB: 11.9,
    moe: false,
    kvKB: 32,
    quality: 3,
  },
  {
    id: 'qwen3.6-35b-a3b',
    name: 'Qwen3.6 35B-A3B',
    family: '35B mixture of experts · Qwen',
    blurb: 'Big-model reading at small-model speed: only 3B of it works on each word, so it stays quick with its experts in RAM. Needs 32 GB of RAM.',
    license: 'Apache 2.0',
    file: llm('unsloth/Qwen3.6-35B-A3B-GGUF', 'Qwen3.6-35B-A3B-UD-Q4_K_M.gguf', 22_134_528_992),
    paramsB: 34.7,
    activeB: 3,
    moe: true,
    kvKB: 20,
    quality: 4,
  },
  {
    id: 'gemma-4-26b-a4b',
    name: 'Gemma 4 26B-A4B',
    family: '26B mixture of experts · Google',
    blurb: 'Google’s quick large model: about 4B at work on each word, good prose. Comfortable with 24 GB of RAM or a 16 GB card.',
    license: 'Apache 2.0',
    file: llm('unsloth/gemma-4-26B-A4B-it-GGUF', 'gemma-4-26B-A4B-it-UD-Q4_K_M.gguf', 16_947_541_728),
    paramsB: 25.2,
    activeB: 4,
    moe: true,
    kvKB: 20,
    quality: 4,
  },
  {
    id: 'qwen3.8-27b',
    name: 'Qwen3.8 27B',
    family: '27B · Qwen',
    blurb: 'The most capable reader here, closest to Claude. Needs a 24 GB graphics card to run at a useful speed.',
    license: 'Apache 2.0',
    file: llm('unsloth/Qwen3.8-27B-GGUF', 'Qwen3.8-27B-UD-Q4_K_M.gguf', 16_464_440_224),
    paramsB: 27.3,
    activeB: 27.3,
    moe: false,
    kvKB: 64,
    quality: 5,
  },
  {
    id: 'gemma-4-31b',
    name: 'Gemma 4 31B',
    family: '31B · Google',
    blurb: 'Google’s largest open model: excellent prose and summaries. Needs a 24 GB graphics card.',
    license: 'Apache 2.0',
    file: llm('unsloth/gemma-4-31B-it-GGUF', 'gemma-4-31B-it-Q4_K_M.gguf', 18_323_733_440),
    paramsB: 30.7,
    activeB: 30.7,
    moe: false,
    kvKB: 80,
    quality: 5,
  },
];

export const localTextModel = (id: string | undefined) => LOCAL_TEXT_MODELS.find((m) => m.id === id);

/** This computer, as far as the server can tell. */
export interface Hardware {
  /** On Apple silicon the graphics share system memory: vramGB is the share the graphics may use. */
  gpu: { name: string; vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'other'; vramGB: number; freeGB?: number } | null;
  ramGB: number;
  freeRamGB: number;
  /** Memory speed in MT/s and the number of sticks, when Windows reports them. */
  ram?: { mts: number; sticks: number; kind?: 'DDR4' | 'DDR5' | 'DDR3' };
  cpu: { name: string; threads: number };
}

/** A speed measured on this computer. */
export interface Bench {
  /** Tokens written per second. (`pps`, prompt tokens read per second, came from too short a
   *  prompt to mean much; older measurements may still have it.) */
  tps: number;
  pps?: number;
  at: number;
}

/** What the server reports about local models. */
export interface LocalStatus {
  /** Local models run only where the app's server runs on the author's computer. */
  available: boolean;
  dir: string;
  /** The server's system and processor, which decide the runtime builds offered. */
  platform: string;
  arch: string;
  runtime: { installed: boolean; build?: RuntimeBuild['id']; version?: string };
  gpu: { name: string; vramGB: number } | null;
  hardware: Hardware;
  freeGB: number | null;
  models: Record<string, { installed: boolean; bytesOnDisk: number; /** How long the last painting took, in seconds. */ lastSeconds?: number }>;
  /** Installs in progress (or failed), by model id, 'runtime' or 'text-runtime'. */
  jobs: Record<string, { done: number; total: number; error?: string; file?: string }>;
  /** A painting running now. */
  busy: boolean;
  text: {
    runtime: { installed: boolean; build?: RuntimeBuild['id']; version?: string };
    models: Record<string, { installed: boolean; bytesOnDisk: number; bench?: Bench }>;
    /** The local model that reads the book instead of Claude, if one is chosen. */
    using: string | null;
    /** The model loaded in memory now. */
    loaded: string | null;
  };
}
