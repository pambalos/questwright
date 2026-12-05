import 'server-only';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Aspect } from '@questwright/engine';
import { hardware } from './hardware';
import { localModel, LOCAL_MODELS, LOCAL_TEXT_MODELS, RUNTIME, TEXT_RUNTIME, type LocalFile, type LocalModel, type LocalStatus, type RuntimeBuild } from './local-catalog';
import { cancelJob, exeName, filePath, freeDiskGB, installFiles, installRuntimeBuild, jobList, localAvailable, manifest, onDisk, pickBuild, removeFiles, root, updateManifest } from './local-store';
import { loadedTextModel, onCard, stopTextServer, textRuntimeDir } from './local-text';

/**
 * Installs, removes and runs local image models (stable-diffusion.cpp), and
 * reports on both kinds of local model and the hardware they run on.
 */

export { cancelJob } from './local-store';

const runtimeDir = () => join(root(), 'runtime');
let painting = false;

export async function localStatus(): Promise<LocalStatus> {
  const m = manifest();
  const hw = await hardware();
  const models: LocalStatus['models'] = {};
  for (const lm of LOCAL_MODELS)
    models[lm.id] = { installed: Boolean(m.models[lm.id]) && lm.files.every((f) => existsSync(filePath(f))), bytesOnDisk: lm.files.reduce((n, f) => n + onDisk(f), 0), lastSeconds: m.models[lm.id]?.lastSeconds };
  const textModels: LocalStatus['text']['models'] = {};
  for (const tm of LOCAL_TEXT_MODELS) textModels[tm.id] = { installed: Boolean(m.textModels?.[tm.id]) && existsSync(filePath(tm.file)), bytesOnDisk: onDisk(tm.file), bench: m.textModels?.[tm.id]?.bench };
  const textRuntime = { installed: Boolean(m.textRuntime) && existsSync(join(textRuntimeDir(), exeName(TEXT_RUNTIME.bin))), build: m.textRuntime?.build, version: m.textRuntime?.version };
  return {
    available: localAvailable(),
    dir: root(),
    platform: process.platform,
    arch: process.arch,
    runtime: { installed: Boolean(m.runtime) && existsSync(join(runtimeDir(), exeName(RUNTIME.bin))), build: m.runtime?.build, version: m.runtime?.version },
    gpu: hw.gpu && hw.gpu.vendor === 'nvidia' ? { name: hw.gpu.name, vramGB: hw.gpu.vramGB } : null,
    hardware: hw,
    freeGB: freeDiskGB(),
    models,
    jobs: jobList(),
    busy: painting,
    text: {
      runtime: textRuntime,
      models: textModels,
      using: m.textUsing && textModels[m.textUsing]?.installed && textRuntime.installed ? m.textUsing : null,
      loaded: loadedTextModel(),
    },
  };
}

/** Installs the painting runtime build that suits this computer. */
export async function installRuntime(buildId?: RuntimeBuild['id']) {
  const build = await pickBuild(RUNTIME.builds, buildId);
  await installRuntimeBuild('runtime', runtimeDir(), RUNTIME.bin, build, () => updateManifest((m) => void (m.runtime = { build: build.id, version: RUNTIME.version })));
}

export function uninstallRuntime() {
  cancelJob('runtime');
  rmSync(runtimeDir(), { recursive: true, force: true });
  updateManifest((m) => void delete m.runtime);
}

export async function installModel(id: string) {
  const lm = localModel(id);
  if (!lm) throw new Error('That model is not in the catalogue.');
  await installFiles(id, lm.files, () => updateManifest((m) => void (m.models[id] = { installedAt: Date.now() })));
}

/** Removes a model, and every file of it that no other installed model uses. */
export function uninstallModel(id: string) {
  cancelJob(id);
  updateManifest((m) => void delete m.models[id]);
  const lm = localModel(id);
  if (lm) removeFiles(lm.files, id);
}

/* ---------- painting ---------- */

const FLAG: Record<LocalFile['role'], string> = { model: '-m', diffusion: '--diffusion-model', vae: '--vae', clip_l: '--clip_l', clip_g: '--clip_g', t5xxl: '--t5xxl', llm: '--llm' };

/** Width and height for an aspect, near the model's own resolution, in multiples of 64. */
function size(lm: LocalModel, aspect: Aspect): [number, number] {
  const [a, b] = aspect.split(':').map(Number) as [number, number];
  const area = lm.defaults.width * lm.defaults.height;
  const w = Math.sqrt((area * a) / b);
  const r = (x: number) => Math.max(256, Math.round(x / 64) * 64);
  return [r(w), r(area / w)];
}

export class LocalError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Paints with an installed model. One painting at a time: they share the graphics card. */
export async function paintLocal(id: string, job: { prompt: string; negative?: string; aspect: Aspect; init?: { mime: string; data: string }; strength?: number }): Promise<{ mime: string; data: string; model: string }> {
  const lm = localModel(id);
  if (!lm) throw new LocalError(400, 'That local model is not in the catalogue.');
  const status = await localStatus();
  if (!status.runtime.installed) throw new LocalError(503, 'The local runtime is not installed. Install it in Settings → Local models.');
  if (!status.models[id]?.installed) throw new LocalError(503, `${lm.name} is not installed. Install it in Settings → Local models.`);
  if (painting) throw new LocalError(429, 'A local painting is already running; it will be free in a moment.');
  painting = true;
  // The card is taken in turn with the text model's requests (onCard): a reading in progress
  // finishes first, and none starts (or reloads the text model) until the painting is done.
  return onCard(() => paint(lm, id, job)).finally(() => {
    painting = false;
  });
}

async function paint(lm: LocalModel, id: string, job: { prompt: string; negative?: string; aspect: Aspect; init?: { mime: string; data: string }; strength?: number }): Promise<{ mime: string; data: string; model: string }> {
  // A text model loaded on the card would leave too little memory to paint; it starts again on the next request.
  await stopTextServer();
  const started = Date.now();
  const work = join(tmpdir(), `qw-local-${Date.now()}`);
  mkdirSync(work, { recursive: true });
  try {
    const [w, h] = size(lm, job.aspect);
    const out = join(work, 'out.png');
    const args = [
      ...lm.files.flatMap((f) => [FLAG[f.role], filePath(f)]),
      '-p', job.prompt,
      ...(job.negative ?? lm.negative ? ['-n', (job.negative ?? lm.negative)!] : []),
      '-W', String(w), '-H', String(h),
      '--steps', String(lm.defaults.steps),
      '--cfg-scale', String(lm.defaults.cfg),
      '--sampling-method', lm.defaults.sampler,
      ...(lm.defaults.scheduler ? ['--scheduler', lm.defaults.scheduler] : []),
      '-s', String(Math.floor(Math.random() * 2 ** 31)),
      ...(lm.extraArgs ?? []),
      '-o', out,
    ];
    if (job.init) {
      // The subject's approved painting: an edit model works from it; others start from it and repaint.
      const init = join(work, `init.${job.init.mime.split('/')[1] ?? 'png'}`);
      writeFileSync(init, Buffer.from(job.init.data, 'base64'));
      if (lm.reference === 'edit') args.push('-r', init);
      else args.push('-i', init, '--strength', String(job.strength ?? 0.65));
    }
    const log: string[] = [];
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(join(runtimeDir(), exeName(RUNTIME.bin)), args, { cwd: runtimeDir(), windowsHide: true });
      const keep = (d: Buffer) => {
        log.push(String(d));
        if (log.length > 200) log.splice(0, log.length - 200);
      };
      child.stdout.on('data', keep);
      child.stderr.on('data', keep);
      const timer = setTimeout(() => child.kill(), 15 * 60_000);
      child.on('error', reject);
      child.on('close', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    if (code !== 0 || !existsSync(out)) {
      const tail = log.join('').trim().split('\n').slice(-6).join('\n');
      console.error(`[local] ${lm.id} exited ${code}:\n${log.join('')}`);
      throw new LocalError(502, `${lm.name} failed${/out of memory|cudaMalloc|OOM/i.test(tail) ? ': not enough graphics memory. Try a smaller model or aspect.' : `: ${tail.slice(-300)}`}`);
    }
    const seconds = Math.round((Date.now() - started) / 1000);
    updateManifest((m) => void (m.models[id] && (m.models[id].lastSeconds = seconds)));
    return { mime: 'image/png', data: readFileSync(out).toString('base64'), model: lm.id };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
