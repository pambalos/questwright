/**
 * Will a local model run well on this computer? Estimates from the hardware:
 * memory needed against memory there is, and speed. Writing a word reads every
 * active weight once, so text speed follows memory bandwidth; painting follows
 * the graphics card's arithmetic. Rough by design, and replaced by a measured
 * speed once the model has been tried.
 */

import { TEXT_CONTEXT, type Hardware, type LocalModel, type LocalTextModel } from './local-catalog';

/** Memory bandwidth (GB/s) and FP32 TFLOPS of common cards, most specific name first. */
const GPUS: [RegExp, number, number][] = [
  [/5090/, 1792, 104.8], [/5080/, 960, 56.3], [/5070 ?Ti/, 896, 43.9], [/5070/, 672, 30.9], [/5060 ?Ti/, 448, 23.7], [/5060/, 448, 19.2],
  [/4090/, 1008, 82.6], [/4080 ?Super/, 736, 52.2], [/4080/, 717, 48.7], [/4070 ?Ti ?Super/, 672, 44.1], [/4070 ?Ti/, 504, 40.1], [/4070 ?Super/, 504, 35.5], [/4070/, 504, 29.1], [/4060 ?Ti/, 288, 22.1], [/4060/, 272, 15.1],
  [/3090 ?Ti/, 1008, 40], [/3090/, 936, 35.6], [/3080 ?Ti/, 912, 34.1], [/3080/, 760, 29.8], [/3070 ?Ti/, 608, 21.7], [/3070/, 448, 20.3], [/3060 ?Ti/, 448, 16.2], [/3060/, 360, 12.7], [/3050/, 224, 9.1],
  [/2080 ?Ti/, 616, 13.4], [/2080/, 448, 10], [/2070/, 448, 7.5], [/2060/, 336, 6.5], [/16[56]0/, 192, 5], [/1080 ?Ti/, 484, 11.3], [/1080/, 320, 8.9], [/1070/, 256, 6.5],
  [/9070 ?XT/, 640, 48.7], [/9070/, 640, 36.1], [/9060 ?XT/, 320, 25.6], [/7900 ?XTX/, 960, 61.4], [/7900 ?XT/, 800, 51.5], [/7900 ?GRE/, 576, 46], [/7800 ?XT/, 624, 37.3], [/7700 ?XT/, 432, 35.2], [/7600/, 288, 21.5],
  [/6950 ?XT/, 576, 23.7], [/6900 ?XT/, 512, 23], [/6800 ?XT/, 512, 20.7], [/6800/, 512, 16.2], [/6700 ?XT/, 384, 13.2], [/66[05]0/, 224, 8.9],
  [/B580/, 456, 13.7], [/B570/, 380, 11], [/A770/, 560, 19.7], [/A750/, 512, 17.2],
];

export interface GpuSpeed {
  bandwidth: number;
  tflops: number;
  /** Found in the table, rather than guessed from its memory. */
  known: boolean;
}

export function gpuSpeed(gpu: NonNullable<Hardware['gpu']>): GpuSpeed {
  const row = GPUS.find(([re]) => re.test(gpu.name));
  // Laptop parts run the same chip slower.
  const laptop = /laptop|mobile|max-q/i.test(gpu.name) ? 0.7 : 1;
  if (row) return { bandwidth: row[1] * laptop, tflops: row[2] * laptop, known: true };
  return { bandwidth: (40 * gpu.vramGB + 100) * laptop, tflops: 2.5 * gpu.vramGB * laptop, known: false };
}

/** System memory bandwidth in GB/s: two channels at most on a desktop, 8 bytes per transfer. */
export function ramBandwidth(hw: Hardware): number {
  if (!hw.ram?.mts) return hw.ram?.kind === 'DDR5' ? 70 : 40;
  return (hw.ram.mts * 8 * Math.min(2, Math.max(1, hw.ram.sticks))) / 1000;
}

/** A graphics card worth running on: integrated graphics share system memory, so they count as none. */
export function usableGpu(hw: Hardware): NonNullable<Hardware['gpu']> | null {
  return hw.gpu && hw.gpu.vramGB >= 3 ? hw.gpu : null;
}

export type Verdict = 'great' | 'good' | 'slow' | 'too-slow' | 'no-fit';

export interface TextFit {
  /** Memory the model takes with its context, in GB. */
  needGB: number;
  /** Where it would run: all on the card, split between card and RAM, or on the processor. */
  placement: 'gpu' | 'split' | 'cpu';
  /** Share of the model on the graphics card, 0 to 1. */
  onGpu: number;
  /** Estimated tokens written per second, and prompt tokens read per second. */
  tps: number;
  pps: number;
  /** Seconds to read a typical batch: about 9,000 tokens in, 1,500 out. */
  batchSeconds: number;
  verdict: Verdict;
  /** One line on why. */
  why: string;
}

const GB = 1024 ** 3;
/** Kept free on the card for the screen and the browser, as llama.cpp's own fitting does. */
const GPU_MARGIN = 1.5;
/** Kept free in RAM for Windows, the app and the book. */
const RAM_MARGIN = 6;

function verdictOf(tps: number): Verdict {
  return tps >= 25 ? 'great' : tps >= 10 ? 'good' : tps >= 4 ? 'slow' : 'too-slow';
}

/** `measuredTps`: the speed test's writing speed on this computer, when it has been run; it
 *  replaces the estimate in the verdict and the batch time (prompt reading stays estimated). */
export function textFit(m: LocalTextModel, hw: Hardware, ctx = TEXT_CONTEXT, measuredTps?: number): TextFit {
  const weights = m.file.bytes / GB;
  const kv = (m.kvKB * ctx) / 1024 ** 2;
  const needGB = weights + kv + 0.6;
  // Bytes read for each token written: everything for a dense model, the active share for a mixture of experts.
  const active = weights * (m.activeB / m.paramsB);
  const gpu = usableGpu(hw);
  const ramBw = ramBandwidth(hw) * 0.5;
  const ramFree = hw.ramGB - RAM_MARGIN;
  // Quantised matrix maths on a desktop core, with AVX2: about 150 GFLOPS a thread at best.
  const cpuTflops = Math.max(0.4, hw.cpu.threads * 0.15);

  let placement: TextFit['placement'] = 'cpu';
  let onGpu = 0;
  let secPerToken = active / ramBw;
  let pps = (cpuTflops * 1e12 * 0.3) / (2 * m.activeB * 1e9);
  let inRam = needGB;

  if (gpu) {
    const sp = gpuSpeed(gpu);
    const eff = gpu.vendor === 'nvidia' ? 0.65 : 0.5;
    const budget = gpu.vramGB - GPU_MARGIN;
    const gpuBw = sp.bandwidth * eff;
    pps = (sp.tflops * 1e12 * (gpu.vendor === 'nvidia' ? 0.5 : 0.3)) / (2 * m.activeB * 1e9);
    if (needGB <= budget) {
      placement = 'gpu';
      onGpu = 1;
      secPerToken = active / gpuBw;
      inRam = 0;
    } else if (m.moe) {
      // Experts in RAM, everything else on the card: about a tenth of the weights, and the context.
      const dense = weights * 0.1;
      const expertsOnGpu = Math.max(0, Math.min(weights - dense, budget - dense - kv - 0.6));
      onGpu = Math.min(1, (dense + expertsOnGpu) / weights);
      if (onGpu > 0) {
        placement = 'split';
        const activeDense = active * 0.35;
        const activeExperts = active - activeDense;
        const share = expertsOnGpu / (weights - dense);
        secPerToken = activeDense / gpuBw + (activeExperts * share) / gpuBw + (activeExperts * (1 - share)) / ramBw;
        inRam = weights - dense - expertsOnGpu;
      }
    } else {
      const fits = Math.max(0, budget - kv - 0.6);
      onGpu = Math.min(1, fits / weights);
      if (onGpu > 0.05) {
        placement = 'split';
        secPerToken = (active * onGpu) / gpuBw + (active * (1 - onGpu)) / ramBw;
        inRam = weights * (1 - onGpu);
      }
    }
  }

  // Each token also pays a fixed cost to launch its work, whatever the size.
  const tps = measuredTps && measuredTps > 0 ? measuredTps : 1 / (secPerToken + (gpu ? 0.0025 : 0.004));
  // Weights left in RAM cross to the card for each 512-token chunk of a long prompt, at roughly PCIe 4 speed.
  if (gpu && inRam > 0) pps = Math.min(pps, (512 * 20) / inRam);
  const batchSeconds = 9000 / pps + 1500 / tps;
  const where = placement === 'gpu' ? `all on the ${gpu?.name.replace(/NVIDIA GeForce |AMD Radeon /, '')}` : placement === 'split' ? `${Math.round(onGpu * 100)}% on the graphics card, the rest in RAM` : 'on the processor';
  if (inRam > ramFree) return { needGB, placement, onGpu, tps, pps, batchSeconds, verdict: 'no-fit', why: `Needs ${Math.ceil(inRam + RAM_MARGIN)} GB of RAM with its share off the card; this computer has ${Math.round(hw.ramGB)} GB.` };
  const verdict = verdictOf(tps);
  return { needGB, placement, onGpu, tps, pps, batchSeconds, verdict, why: `Runs ${where}.` };
}

export interface ImageFit {
  /** Estimated seconds for one painting at the model's own size. */
  seconds: number;
  verdict: Verdict;
  why: string;
}

/** Painting speed: steps × the model's size over the card's arithmetic, slower when it does not fit and spills to RAM. */
export function imageFit(m: LocalModel, hw: Hardware): ImageFit {
  const gpu = usableGpu(hw);
  const total = m.files.reduce((n, f) => n + f.bytes, 0) / GB;
  if (!gpu) {
    const cpu = Math.max(0.2, hw.cpu.threads * 0.035);
    const seconds = 20 + (m.defaults.steps * m.paramsB * 6) / cpu;
    if (total + RAM_MARGIN > hw.ramGB) return { seconds, verdict: 'no-fit', why: `Needs about ${Math.ceil(total + RAM_MARGIN)} GB of RAM.` };
    return { seconds, verdict: seconds < 120 ? 'slow' : 'too-slow', why: 'No graphics card found: it paints on the processor.' };
  }
  const sp = gpuSpeed(gpu);
  const short = m.vram > gpu.vramGB;
  const seconds = 8 + ((m.defaults.steps * m.paramsB * 6) / (sp.tflops * (gpu.vendor === 'nvidia' ? 1 : 0.7))) * (short ? 1.8 : 1);
  if (m.vram > gpu.vramGB * 2 || total + RAM_MARGIN > hw.ramGB + gpu.vramGB) return { seconds, verdict: 'no-fit', why: `Wants ${m.vram} GB of graphics memory; this card has ${gpu.vramGB} GB.` };
  const verdict: Verdict = seconds <= 25 ? 'great' : seconds <= 60 ? 'good' : seconds <= 180 ? 'slow' : 'too-slow';
  return { seconds, verdict, why: short ? `Wants ${m.vram} GB of graphics memory and this card has ${gpu.vramGB} GB: parts wait in RAM.` : `Fits in the ${gpu.vramGB} GB of graphics memory.` };
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  great: 'Runs great',
  good: 'Runs well',
  slow: 'Slow',
  'too-slow': 'Very slow',
  'no-fit': 'Won’t fit',
};

/** "12 s", "3 min", "1.5 h". */
export function duration(s: number): string {
  if (s < 90) return `${Math.max(1, Math.round(s))} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

/** The best text model this computer runs at a useful speed. */
export function recommendedText(models: LocalTextModel[], hw: Hardware): string | null {
  const all = models.map((m) => ({ m, f: textFit(m, hw) }));
  const ok = all.filter(({ f }) => f.verdict === 'great' || f.verdict === 'good');
  ok.sort((a, b) => b.m.quality - a.m.quality || b.f.tps - a.f.tps);
  // On a computer where nothing is quick, the quickest that still fits.
  const slow = all.filter(({ f }) => f.verdict === 'slow').sort((a, b) => b.f.tps - a.f.tps);
  return ok[0]?.m.id ?? slow[0]?.m.id ?? null;
}

/** The best painting model for this computer: quick enough, then the one with most styles it does well. */
export function recommendedImage(models: LocalModel[], hw: Hardware): string | null {
  const ok = models.map((m) => ({ m, f: imageFit(m, hw) })).filter(({ f }) => f.verdict === 'great' || f.verdict === 'good');
  ok.sort((a, b) => Number(b.f.verdict === 'great') - Number(a.f.verdict === 'great') || b.m.goodAt.length - a.m.goodAt.length);
  return ok[0]?.m.id ?? null;
}
