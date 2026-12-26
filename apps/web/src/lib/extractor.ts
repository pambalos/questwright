'use client';

import { describeChange, flatten, fold, memoryFor, summarizeSheet } from '@questwright/engine';
import { useEffect } from 'react';
import type { ImageProvider } from './image-providers';
import { desktop } from './desktop';
import { fetchLocal } from './illustrator';
import { useStudio, type AiBackend, type StudioState } from './store';

const MAX_IN_FLIGHT = 2;
/** How long the author must stop typing before the paragraph under the cursor is read. */
const IDLE_MS = 4000;

function requestFor(s: StudioState, pid: string) {
  const flat = flatten(s.manuscript);
  const p = flat.find((x) => x.id === pid);
  if (!p) return null;
  const before = fold(s.project, s.manuscript, p.index - 1);
  const name = (id: string) => s.project.characters[id]?.name ?? id;
  return {
    text: p.text,
    body: {
      paragraph: p.text,
      previous: flat[p.index - 1]?.text,
      characters: Object.values(s.project.characters)
        .filter((c) => !c.mergedInto)
        .map((c) => ({ name: c.name, aliases: c.aliases })),
      world: before.world,
      compendium: before.compendium.map((e) => e.name).slice(0, 400),
      memory: memoryFor(before, [flat[p.index - 1]?.text ?? '', p.text]),
      sheets: Object.values(before.sheets)
        .filter((sh) => sh.promoted)
        .map((sh) => summarizeSheet(name(sh.characterId), sh)),
      parsed: s.project.records
        .filter((r) => r.paragraphId === pid && r.source === 'parser')
        .map((r) => (r.change.kind === 'merge' || r.change.kind === 'lore' || r.change.kind === 'relation' ? describeChange(r.change, name) : `${name(r.change.character)}: ${describeChange(r.change, name)}`)),
    },
  };
}

async function run(pid: string) {
  const s = useStudio.getState();
  const req = requestFor(s, pid);
  if (!req) return;
  s.startExtraction(pid);
  try {
    const res = await fetch('/api/extract', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-qw-access': s.accessCode },
      body: JSON.stringify(req.body),
    });
    const data = (await res.json().catch(() => ({}))) as { result?: unknown; error?: string };
    if (res.status === 401) useStudio.getState().setAiStatus('locked');
    if (!res.ok || !data.result) throw new Error(data.error ?? `The server answered ${res.status}.`);
    useStudio.getState().finishExtraction(pid, req.text, data.result as Parameters<StudioState['finishExtraction']>[2]);
  } catch (e) {
    useStudio.getState().failExtraction(pid, req.text, e instanceof Error ? e.message : 'Unknown error');
  }
}

/** Subscription reading: up to this much consecutive prose goes in one request. */
export const BATCH_PARAGRAPHS = 40;
export const BATCH_CHARS = 24000;

/** How many requests reading these paragraphs takes: one each with an API key, batched by chapter with a subscription. */
export function requestsFor(plan: { chapter: number; chars: number }[], batched: boolean): number {
  if (!batched) return plan.length;
  let n = 0;
  let count = 0;
  let chars = 0;
  let chapter = -1;
  for (const p of plan) {
    if (p.chapter !== chapter || count >= BATCH_PARAGRAPHS || chars + p.chars > BATCH_CHARS) {
      n++;
      count = 0;
      chars = 0;
      chapter = p.chapter;
    }
    count++;
    chars += p.chars;
  }
  return n;
}

/** Queued paragraphs from the first one onwards, within one chapter and in manuscript order, up to the batch limits. */
function pickBatch(s: StudioState, ready: (pid: string) => boolean): string[] {
  const flat = flatten(s.manuscript);
  const queued = new Set(s.queue.filter(ready));
  const start = flat.findIndex((p) => queued.has(p.id));
  if (start < 0) return [];
  const out: string[] = [];
  let chars = 0;
  for (let i = start; i < flat.length; i++) {
    const p = flat[i]!;
    if (p.chapterIndex !== flat[start]!.chapterIndex) break;
    // System boxes and paragraphs already read sit between prose; the run carries on past them.
    if (!queued.has(p.id)) continue;
    if (out.length && (out.length >= BATCH_PARAGRAPHS || chars + p.text.length > BATCH_CHARS)) break;
    out.push(p.id);
    chars += p.text.length;
  }
  return out;
}

async function runBatch(pids: string[]) {
  const s = useStudio.getState();
  const flat = flatten(s.manuscript);
  const items = pids.map((pid) => flat.find((x) => x.id === pid)).filter((p) => p !== undefined);
  if (!items.length) return;
  const first = items[0]!;
  const before = fold(s.project, s.manuscript, first.index - 1);
  const name = (id: string) => s.project.characters[id]?.name ?? id;
  const sent = items.map((p) => ({ pid: p.id, sentText: p.text }));
  for (const p of items) s.startExtraction(p.id);
  try {
    const res = await fetch('/api/extract', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-qw-access': s.accessCode },
      body: JSON.stringify({
        mode: 'batch',
        paragraphs: items.map((p, i) => {
          // System boxes skipped since the previous paragraph sent still count as already tracked here.
          const from = i === 0 ? p.index : items[i - 1]!.index + 1;
          const covered = new Set(flat.slice(from, p.index + 1).map((x) => x.id));
          return {
            text: p.text,
            parsed: s.project.records
              .filter((r) => covered.has(r.paragraphId) && r.source === 'parser')
              .map((r) => (r.change.kind === 'merge' || r.change.kind === 'lore' || r.change.kind === 'relation' ? describeChange(r.change, name) : `${name(r.change.character)}: ${describeChange(r.change, name)}`)),
          };
        }),
        previous: flat[first.index - 1]?.text,
        characters: Object.values(s.project.characters)
          .filter((c) => !c.mergedInto)
          .map((c) => ({ name: c.name, aliases: c.aliases })),
        world: before.world,
        compendium: before.compendium.map((e) => e.name).slice(0, 400),
        // What the book has said so far about everyone and everything this passage names.
        memory: memoryFor(before, [flat[first.index - 1]?.text ?? '', ...items.map((p) => p.text)], 24),
        sheets: Object.values(before.sheets)
          .filter((sh) => sh.promoted)
          .map((sh) => summarizeSheet(name(sh.characterId), sh)),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { result?: unknown; error?: string };
    if (res.status === 401) useStudio.getState().setAiStatus('locked');
    if (!res.ok || !Array.isArray(data.result)) throw new Error(data.error ?? `The server answered ${res.status}.`);
    const results = data.result as Parameters<StudioState['finishExtraction']>[2][];
    useStudio.getState().finishExtractions(sent.map((x, i) => ({ ...x, result: results[i] ?? { characters: [], changes: [] } })));
  } catch (e) {
    useStudio.getState().failExtractions(sent, e instanceof Error ? e.message : 'Unknown error');
  }
}

async function skim(chapterId: string) {
  const s = useStudio.getState();
  const chapter = s.project.archive?.chapters.find((c) => c.id === chapterId);
  if (!chapter) return s.failSkim(chapterId, 'That chapter is no longer in the archive.');
  s.startSkim(chapterId);
  try {
    const res = await fetch('/api/extract', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-qw-access': s.accessCode },
      body: JSON.stringify({
        mode: 'skim',
        chapter: chapter.paragraphs.map((p) => p.text).join('\n\n').slice(0, 200000),
        characters: Object.values(s.project.characters).filter((c) => !c.mergedInto).map((c) => ({ name: c.name, aliases: c.aliases })),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { result?: unknown; error?: string };
    if (!res.ok || !data.result) throw new Error(data.error ?? `The server answered ${res.status}.`);
    useStudio.getState().finishSkim(chapterId, data.result as Parameters<StudioState['finishSkim']>[1]);
  } catch (e) {
    useStudio.getState().failSkim(chapterId, e instanceof Error ? e.message : 'Unknown error');
  }
}

/** Reads finished paragraphs in the background, a couple at a time; skims archived chapters when nothing else waits. */
export function useExtractor() {
  useEffect(() => {
    const tick = () => {
      const s = useStudio.getState();
      if (!s.hydrated || s.aiStatus !== 'on' || !s.aiEnabled) return;
      const batched = s.aiBackend?.kind === 'claude-cli' || s.aiBackend?.kind === 'local';
      // Each subscription request is a Claude Code run, and a local model answers one request at a time, so they go one at a time.
      if (s.inFlight.length >= (batched ? 1 : MAX_IN_FLIGHT)) return;
      const idle = Date.now() - s.lastEditAt > IDLE_MS;
      const texts = new Map(s.manuscript.chapters.flatMap((c) => c.paragraphs).map((p) => [p.id, p.text]));
      const ready = (id: string) => !s.inFlight.includes(id) && (idle || id !== s.cursorPid) && s.failed[id] !== texts.get(id);
      if (batched) {
        // Wait for a pause in typing so a batch is not cut short by the paragraph being written.
        const pids = idle ? pickBatch(s, ready) : [];
        if (pids.length) return void runBatch(pids);
      } else {
        const pid = s.queue.find(ready);
        if (pid) return void run(pid);
      }
      const next = s.project.skimPending?.[0];
      if (next && !s.skimming && !s.queue.length && !s.inFlight.length) void skim(next);
    };
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);
}

/** Asks the server whether AI extraction is available for this browser. */
export function useAiStatus() {
  const code = useStudio((s) => s.accessCode);
  useEffect(() => {
    let live = true;
    void checkAi(code, () => live);
    return () => {
      live = false;
    };
  }, [code]);
}

/** Asks the server which model reads the book now; again after the author picks a local one. */
export async function checkAi(code = useStudio.getState().accessCode, live: () => boolean = () => true) {
  const { setAiStatus, setImageKeys } = useStudio.getState();
  // The ElevenLabs key is held by the desktop app itself, not the server.
  void desktop()?.hasVoiceKey?.().then((has) => live() && useStudio.getState().setVoiceKey(has), () => undefined);
  try {
    const r = await fetch('/api/status', { headers: { 'x-qw-access': code } });
    const d = (await r.json()) as { ai: boolean; locked: boolean; backend: AiBackend['kind'] | null; plan: string | null; model?: string; modelName?: string; cliSignedOut?: boolean; images?: Record<ImageProvider, boolean> };
    if (!live()) return;
    if (d.images) setImageKeys(d.images);
    void fetchLocal(code);
    const backend = d.backend ? { kind: d.backend, plan: d.plan, model: d.model, modelName: d.modelName, signedOut: d.cliSignedOut } : null;
    setAiStatus(!d.ai ? 'off' : d.locked ? 'locked' : 'on', backend);
  } catch {
    if (live()) setAiStatus('off', null);
  }
}
