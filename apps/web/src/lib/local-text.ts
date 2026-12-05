import 'server-only';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { z } from 'zod/v4';
import { localTextModel, TEXT_CONTEXT, TEXT_RUNTIME, type LocalTextModel, type RuntimeBuild } from './local-catalog';
import { cancelJob, exeName, filePath, installFiles, installRuntimeBuild, manifest, pickBuild, removeFiles, root, updateManifest } from './local-store';

/**
 * Local text models: llama.cpp's llama-server, started on demand with the
 * chosen model and kept running. It decides itself how much of the model fits
 * on the graphics card (--fit on), puts a mixture of experts' experts in RAM
 * when they do not, and unloads the model after ten idle minutes. Answers are
 * held to the request's JSON schema by grammar, then checked again with Zod.
 */

export const textRuntimeDir = () => join(root(), 'llama');

/* ---------- installing ---------- */

export async function installTextRuntime(buildId?: RuntimeBuild['id']) {
  const build = await pickBuild(TEXT_RUNTIME.builds, buildId);
  await installRuntimeBuild('text-runtime', textRuntimeDir(), TEXT_RUNTIME.bin, build, () => updateManifest((m) => void (m.textRuntime = { build: build.id, version: TEXT_RUNTIME.version })));
}

export async function uninstallTextRuntime() {
  cancelJob('text-runtime');
  await stopTextServer();
  rmSync(textRuntimeDir(), { recursive: true, force: true });
  updateManifest((m) => void delete m.textRuntime);
}

export async function installTextModel(id: string) {
  const tm = localTextModel(id);
  if (!tm) throw new Error('That model is not in the catalogue.');
  await installFiles(id, [tm.file], () => updateManifest((m) => void ((m.textModels ??= {})[id] = { installedAt: Date.now() })));
}

export async function uninstallTextModel(id: string) {
  cancelJob(id);
  if (state().server?.id === id) await stopTextServer();
  updateManifest((m) => {
    delete m.textModels?.[id];
    if (m.textUsing === id) m.textUsing = null;
  });
  const tm = localTextModel(id);
  if (tm) removeFiles([tm.file], id);
}

/** Chooses the local model that reads the book, or null to go back to Claude. */
export function chooseTextModel(id: string | null) {
  if (id && !localTextModel(id)) throw new Error('That model is not in the catalogue.');
  if (id && !textModelReady(id)) throw new Error('Install the model and llama.cpp first.');
  updateManifest((m) => void (m.textUsing = id));
}

function textModelReady(id: string): boolean {
  const m = manifest();
  const tm = localTextModel(id);
  return Boolean(tm && m.textModels?.[id] && m.textRuntime && existsSync(filePath(tm.file)) && existsSync(join(textRuntimeDir(), exeName(TEXT_RUNTIME.bin))));
}

/** The local model reading the book, when one is chosen and ready. Read on each request, so choosing one takes effect at once. */
export function textBackendModel(): LocalTextModel | null {
  const id = manifest().textUsing;
  return id && textModelReady(id) ? (localTextModel(id) ?? null) : null;
}

/* ---------- the server ---------- */

interface Server {
  id: string;
  port: number;
  child: ChildProcess;
  ready: Promise<void>;
}

/** Kept on globalThis so a reload of this module in development does not lose (and orphan) a running server. */
const state = () => ((globalThis as { __qwText?: { server: Server | null; chain: Promise<unknown> } }).__qwText ??= { server: null, chain: Promise.resolve() });

export const loadedTextModel = () => state().server?.id ?? null;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

export async function stopTextServer() {
  const s = state().server;
  if (!s) return;
  state().server = null;
  if (s.child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    s.child.once('close', () => resolve());
    s.child.kill();
    setTimeout(resolve, 5000);
  });
}

async function ensureServer(tm: LocalTextModel): Promise<number> {
  const st = state();
  if (st.server && (st.server.id !== tm.id || st.server.child.exitCode !== null)) await stopTextServer();
  if (!st.server) {
    const port = await freePort();
    const args = [
      '-m', filePath(tm.file),
      '-c', String(TEXT_CONTEXT),
      '--host', '127.0.0.1',
      '--port', String(port),
      '-np', '1',
      // Fit the layers (and a mixture of experts' experts) to the card's free memory; the build's
      // default, said here so a build that changes it doesn't silently put the model on the CPU.
      '--fit', 'on',
      // Answers are JSON held to a schema: thinking first would only slow them down.
      '--reasoning', 'off',
      '--no-webui',
      '--sleep-idle-seconds', '600',
    ];
    const child = spawn(join(textRuntimeDir(), exeName(TEXT_RUNTIME.bin)), args, { cwd: textRuntimeDir(), windowsHide: true });
    const log: string[] = [];
    const keep = (d: Buffer) => {
      log.push(String(d));
      if (log.length > 300) log.splice(0, log.length - 300);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    // Not started at all (the exe missing, or blocked by antivirus): an 'error' event, never an
    // exit code. Unhandled, it would take the whole server down.
    let failed: Error | null = null;
    child.on('error', (e) => {
      failed = e;
      console.error(`[local-text] ${tm.id} could not start: ${e.message}`);
    });
    const ready = (async () => {
      const until = Date.now() + 10 * 60_000;
      while (Date.now() < until) {
        if (failed) throw new Error(`${tm.name} could not start: llama.cpp would not run (${(failed as Error).message}). Reinstall it in Settings → Local models.`);
        if (child.exitCode !== null) {
          const tail = log.join('').trim().split('\n').slice(-8).join('\n');
          console.error(`[local-text] ${tm.id} exited ${child.exitCode}:\n${log.join('')}`);
          throw new Error(`${tm.name} could not start${/out of memory|failed to allocate|cudaMalloc/i.test(tail) ? ': not enough memory. Try a smaller model.' : `: ${tail.slice(-300)}`}`);
        }
        const ok = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false);
        if (ok) return;
        await new Promise((r) => setTimeout(r, 500));
      }
      child.kill();
      throw new Error(`${tm.name} took too long to load.`);
    })();
    st.server = { id: tm.id, port, child, ready };
    child.on('close', () => {
      if (state().server?.child === child) state().server = null;
    });
  }
  const server = st.server!;
  try {
    await server.ready;
  } catch (e) {
    if (state().server === server) state().server = null;
    throw e;
  }
  return server.port;
}

process.once('exit', () => state().server?.child.kill());

/* ---------- asking ---------- */

export class LocalTextError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** No answer lists more than this many of anything; a small model caught in a loop stops here instead of at the token limit. */
const MAX_ITEMS = 40;

/**
 * The grammar llama.cpp builds from a schema grows with every bound it
 * enforces, so string limits and patterns are dropped (Zod still checks the
 * answer against the full schema), and every list is capped at MAX_ITEMS.
 */
function loosen(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(loosen);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (['$schema', 'maxItems', 'minItems', 'maxLength', 'minLength', 'pattern', 'format'].includes(k)) continue;
    out[k] = loosen(v);
  }
  if (out.type === 'array') out.maxItems = Math.min(MAX_ITEMS, (node as { maxItems?: number }).maxItems ?? MAX_ITEMS);
  return out;
}

/** Small models sometimes say the same thing twice: identical entries in any list are kept once. */
function dedupe(node: unknown): unknown {
  if (Array.isArray(node)) {
    const seen = new Set<string>();
    return node.map(dedupe).filter((x) => {
      const k = JSON.stringify(x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, dedupe(v)]));
}

/** Sampling for answers: the settings Qwen and Gemma recommend without thinking, with a presence penalty against repeating loops. */
const SAMPLING = { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 1.0 };

interface Completion {
  choices?: { message?: { content?: string }; finish_reason?: string }[];
  timings?: { predicted_per_second?: number; prompt_per_second?: number };
  error?: { message?: string };
}

async function complete(tm: LocalTextModel, body: Record<string, unknown>, signal?: AbortSignal): Promise<Completion> {
  if (signal?.aborted) throw new LocalTextError(499, 'Cancelled.');
  const port = await ensureServer(tm);
  // A request the reader cancelled stops llama.cpp too, instead of keeping the card busy.
  const timeout = AbortSignal.timeout(20 * 60_000);
  const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const data = (await res.json().catch(() => ({}))) as Completion;
  if (!res.ok) {
    const msg = data.error?.message ?? `llama-server answered ${res.status}.`;
    if (/context|exceed/i.test(msg)) throw new LocalTextError(413, `That is too long for ${tm.name}'s ${TEXT_CONTEXT.toLocaleString()}-token context. Try a shorter stretch.`);
    throw new LocalTextError(502, `${tm.name}: ${msg}`);
  }
  return data;
}

/** One request at a time: the model, and the graphics card, are shared. */
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const st = state();
  const run = st.chain.then(fn, fn);
  st.chain = run.catch(() => undefined);
  return run;
}

/** Runs `fn` with the graphics card to itself, in turn with the text model's requests (local
 *  paintings: local.ts). */
export const onCard = queued;

/** A structured answer from the local model, in the shape of `schema`. One retry if it comes back malformed. */
export function askLocal<T>(tm: LocalTextModel, job: { system: string; prompt: string; schema: z.ZodType<T>; maxTokens: number; signal?: AbortSignal }): Promise<T> {
  return queued(async () => {
    const schema = loosen(z.toJSONSchema(job.schema, { io: 'input', unrepresentable: 'any' }));
    let problem = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const data = await complete(tm, {
        messages: [
          { role: 'system', content: job.system },
          { role: 'user', content: problem ? `${job.prompt}\n\nYour previous answer was not valid (${problem}). Answer again with JSON that matches the schema.` : job.prompt },
        ],
        ...SAMPLING,
        max_tokens: job.maxTokens,
        response_format: { type: 'json_schema', json_schema: { name: 'answer', schema } },
        chat_template_kwargs: { enable_thinking: false },
      }, job.signal);
      const choice = data.choices?.[0];
      if (choice?.finish_reason === 'length') {
        console.error(`[local-text] ${tm.id} hit max_tokens; the answer ended:\n${(choice.message?.content ?? '').slice(-1500)}`);
        throw new LocalTextError(502, `${tm.name} ran out of room before finishing its answer.`);
      }
      try {
        const parsed = job.schema.safeParse(dedupe(JSON.parse(choice?.message?.content ?? '')));
        if (parsed.success) return parsed.data;
        problem = parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      } catch {
        problem = 'it was not JSON';
      }
    }
    throw new LocalTextError(502, `${tm.name} answered in an unexpected shape (${problem}).`);
  });
}

/** Measures how fast a model writes on this computer, and remembers it. */
export function benchTextModel(id: string) {
  const tm = localTextModel(id);
  if (!tm || !textModelReady(id)) throw new Error('Install the model and llama.cpp first.');
  return queued(async () => {
    const data = await complete(tm, {
      messages: [{ role: 'user', content: 'Describe a busy market town in a fantasy kingdom, in about 200 words.' }],
      temperature: 0.7,
      max_tokens: 300,
      chat_template_kwargs: { enable_thinking: false },
    });
    const tps = data.timings?.predicted_per_second;
    if (!tps) throw new Error('The speed test returned no timings.');
    // Writing speed only: the test's prompt is a few dozen tokens, too short to time reading by
    const bench = { tps: Math.round(tps * 10) / 10, at: Date.now() };
    updateManifest((m) => {
      const entry = m.textModels?.[id];
      if (entry) entry.bench = bench;
    });
    return bench;
  });
}
