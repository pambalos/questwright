'use client';

import { NARRATION_MODEL, NARRATOR_VOICE, narrationCurrent, narrationSignature, type Narration } from '@questwright/engine';
import { desktop } from './desktop';
import { idbGet, idbSet } from './idb-storage';
import { newId } from './ids';
import { audioKey, useStudio } from './store';

/** Readings being voiced now, by entry key, so a double click is one request. */
const voicing = new Map<string, Promise<Blob>>();

/**
 * The audio for an entry's reading: the stored one when the entry has not
 * changed since it was voiced, otherwise a new reading from ElevenLabs
 * (through the desktop app), stored for next time.
 */
export async function narrationAudio(entryKey: string, text: string): Promise<Blob> {
  const known = useStudio.getState().project.narrations?.[entryKey];
  if (narrationCurrent(known, text)) {
    const kept = await idbGet<Blob>(audioKey(known.id)).catch(() => undefined);
    if (kept) return kept;
  }
  const running = voicing.get(entryKey);
  if (running) return running;
  const job = (async () => {
    const narrate = desktop()?.narrate;
    if (!narrate) throw new Error('Reading aloud needs the Questwright desktop app and an ElevenLabs key.');
    const bytes = await narrate(text, NARRATOR_VOICE, NARRATION_MODEL);
    const blob = new Blob([new Uint8Array(bytes)], { type: 'audio/mpeg' });
    const n: Narration = { id: newId(), signature: narrationSignature(text), voice: NARRATOR_VOICE, model: NARRATION_MODEL, chars: text.length, createdAt: Date.now() };
    await idbSet(audioKey(n.id), blob);
    useStudio.getState().addNarration(entryKey, n);
    return blob;
  })();
  voicing.set(entryKey, job);
  try {
    return await job;
  } finally {
    voicing.delete(entryKey);
  }
}

/** Electron wraps errors from the main process; keep the message the author should see. */
export const ipcMessage = (e: unknown) => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Try again.');
