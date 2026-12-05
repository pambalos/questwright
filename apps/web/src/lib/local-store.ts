import 'server-only';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, statfsSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { download } from './download';
import { hardware } from './hardware';
import { buildsFor, LOCAL_MODELS, LOCAL_TEXT_MODELS, type Bench, type LocalFile, type RuntimeBuild } from './local-catalog';

/**
 * Where local models live, and how they get there. Files live in the app's
 * data folder (QW_DATA_DIR, which the desktop app sets) under local-models/:
 * each runtime in its own folder, model files in files/ (one copy of a file
 * several models share). Nothing here is gated or needs an account;
 * downloads resume after an interruption.
 */

export const exec = promisify(execFile);

/** Windows only for now: the catalogue's llama.cpp and stable-diffusion.cpp builds are Windows zips. */
export const localAvailable = () => process.platform === 'win32';
export const root = () => join(process.env.QW_DATA_DIR || join(homedir(), '.questwright'), 'local-models');
/** Model files, shared between models that use the same one (a VAE or text encoder). */
export const fileDir = () => join(root(), 'files');
export const filePath = (f: LocalFile) => join(fileDir(), f.name);
export const onDisk = (f: LocalFile) => (existsSync(filePath(f)) ? statSync(filePath(f)).size : existsSync(`${filePath(f)}.part`) ? statSync(`${filePath(f)}.part`).size : 0);
const manifestPath = () => join(root(), 'installed.json');

export interface Manifest {
  runtime?: { build: RuntimeBuild['id']; version: string };
  models: Record<string, { installedAt: number; lastSeconds?: number }>;
  textRuntime?: { build: RuntimeBuild['id']; version: string };
  textModels?: Record<string, { installedAt: number; bench?: Bench }>;
  /** The local model chosen to read the book instead of Claude. */
  textUsing?: string | null;
}

export function manifest(): Manifest {
  try {
    return JSON.parse(readFileSync(manifestPath(), 'utf8')) as Manifest;
  } catch {
    return { models: {} };
  }
}
export function saveManifest(m: Manifest) {
  mkdirSync(root(), { recursive: true });
  writeFileSync(manifestPath(), JSON.stringify(m, null, 2));
}
/** Reads, changes and writes the manifest in one go. */
export function updateManifest(fn: (m: Manifest) => void) {
  const m = manifest();
  fn(m);
  saveManifest(m);
}

export function freeDiskGB(): number | null {
  try {
    mkdirSync(root(), { recursive: true });
    const fs = statfsSync(root());
    return Math.round((fs.bavail * fs.bsize) / 1024 ** 3);
  } catch {
    return null;
  }
}

/* ---------- jobs (installs) ---------- */

type Job = { done: number; total: number; error?: string; file?: string; abort: AbortController };
export const jobs = new Map<string, Job>();

export const jobList = () => Object.fromEntries([...jobs].map(([k, j]) => [k, { done: j.done, total: j.total, error: j.error, file: j.file }]));

export async function runJob(key: string, files: { url: string; dest: string; bytes: number; label: string }[], finish: () => Promise<void> | void) {
  if (jobs.get(key) && !jobs.get(key)!.error) return;
  const job: Job = { done: 0, total: files.reduce((n, f) => n + f.bytes, 0), abort: new AbortController() };
  jobs.set(key, job);
  void (async () => {
    let before = 0;
    try {
      for (const f of files) {
        job.file = f.label;
        await download(f.url, f.dest, { expectedBytes: f.bytes || undefined, signal: job.abort.signal, onProgress: (p) => (job.done = before + p.done) });
        before += f.bytes || statSync(f.dest).size;
        job.done = before;
      }
      await finish();
      jobs.delete(key);
    } catch (e) {
      job.error = job.abort.signal.aborted ? 'Cancelled.' : e instanceof Error ? e.message : 'The install failed.';
    }
  })();
}

export function cancelJob(key: string) {
  const j = jobs.get(key);
  if (!j) return;
  j.abort.abort();
  jobs.delete(key);
}

/** Downloads model files into the shared folder; `finish` records the install. */
export function installFiles(key: string, files: LocalFile[], finish: () => void) {
  mkdirSync(fileDir(), { recursive: true });
  return runJob(key, files.map((f) => ({ url: f.url, bytes: f.bytes, dest: filePath(f), label: f.name })), finish);
}

/** Deletes these files, except any another installed (or installing) model of either kind still uses. */
export function removeFiles(files: LocalFile[], exceptId: string) {
  const m = manifest();
  const keep = new Set([
    ...LOCAL_MODELS.filter((o) => o.id !== exceptId && (m.models[o.id] || jobs.has(o.id))).flatMap((o) => o.files.map((f) => f.name)),
    ...LOCAL_TEXT_MODELS.filter((o) => o.id !== exceptId && (m.textModels?.[o.id] || jobs.has(o.id))).map((o) => o.file.name),
  ]);
  for (const f of files) {
    if (keep.has(f.name)) continue;
    rmSync(filePath(f), { force: true });
    rmSync(`${filePath(f)}.part`, { force: true });
  }
}

/* ---------- runtimes ---------- */

/** A runtime's executable file name on this system: "llama-server.exe" on Windows, "llama-server" elsewhere. */
export const exeName = (bin: string) => (process.platform === 'win32' ? `${bin}.exe` : bin);

/**
 * Unpacks a zip or tar.gz. Windows 10 and later ship bsdtar in System32, which
 * reads both; it is called by full path, because another tar on the PATH (Git's
 * GNU tar) reads "C:" as a remote host and cannot unpack zips. macOS's tar is
 * bsdtar too, and keeps the executables' permissions and the libraries' links.
 */
async function unzip(file: string, dir: string) {
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  if (process.platform !== 'win32' || existsSync(tar)) {
    await exec(tar, ['-xf', file, '-C', dir], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    return;
  }
  await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${file.replace(/'/g, "''")}' -DestinationPath '${dir.replace(/'/g, "''")}' -Force`], { windowsHide: true });
}

/** Some release zips put everything in a sub-folder: lift it up a level. */
function flattenExe(dir: string, exe: string) {
  if (existsSync(join(dir, exe))) return;
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const sub = join(dir, d.name);
    if (!existsSync(join(sub, exe))) continue;
    for (const f of readdirSync(sub)) {
      rmSync(join(dir, f), { recursive: true, force: true });
      renameSync(join(sub, f), join(dir, f));
    }
    rmSync(sub, { recursive: true, force: true });
    return;
  }
}

/**
 * The build that suits this computer, among those for its system and
 * processor: Metal on Apple silicon, CUDA for an NVIDIA card, Vulkan for
 * another card, otherwise the processor.
 */
export async function pickBuild(all: RuntimeBuild[], id?: RuntimeBuild['id']): Promise<RuntimeBuild> {
  const builds = buildsFor(all, process.platform, process.arch);
  const g = (await hardware()).gpu;
  const best = g?.vendor === 'apple' ? 'metal' : g?.vendor === 'nvidia' ? 'cuda' : g && g.vramGB >= 3 ? 'vulkan' : 'cpu';
  const build = builds.find((b) => b.id === id) ?? builds.find((b) => b.id === best) ?? builds[0];
  if (!build) throw new Error(`No runtime build is listed for ${process.platform === 'darwin' ? 'this Mac' : 'this computer'} (${process.platform} ${process.arch}).`);
  return build;
}

/** Downloads and unpacks a runtime build (and its extra archives) into `dir`, then `done` records it. */
export async function installRuntimeBuild(key: string, dir: string, bin: string, build: RuntimeBuild, done: () => void) {
  const exe = exeName(bin);
  mkdirSync(dir, { recursive: true });
  const archives = [build, ...(build.extras ?? [])].map((a, i) => {
    const name = a.url.split('/').pop()!;
    // Keep the archive's own extension: tar works out the format from the file itself, but a name that matches helps anyone looking.
    return { url: a.url, bytes: a.bytes, dest: join(dir, `download-${i}${name.endsWith('.tar.gz') ? '.tar.gz' : '.zip'}`), label: name };
  });
  await runJob(key, archives, async () => {
    for (const a of archives) {
      await unzip(a.dest, dir);
      unlinkSync(a.dest);
    }
    flattenExe(dir, exe);
    if (!existsSync(join(dir, exe))) throw new Error(`The runtime archive had no ${exe}.`);
    if (process.platform !== 'win32') chmodSync(join(dir, exe), 0o755);
    done();
  });
}
