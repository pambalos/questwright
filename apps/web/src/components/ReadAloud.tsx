'use client';

import { narrationCurrent } from '@questwright/engine';
import { useEffect, useRef, useState } from 'react';
import { desktop } from '@/lib/desktop';
import { ipcMessage, narrationAudio } from '@/lib/narrator';
import { useStudio } from '@/lib/store';

/**
 * "Read aloud" for a codex entry, in the narrator's voice. Desktop app only
 * (the ElevenLabs key lives there); without a key the button says how to add one.
 * An entry that has not changed since it was voiced plays its saved reading.
 */
export function ReadAloud({ entryKey, text }: { entryKey: string; text: string }) {
  const hasKey = useStudio((s) => s.voiceKey);
  const saved = useStudio((s) => s.project.narrations?.[entryKey]);
  const toast = useStudio((s) => s.toast);
  const [state, setState] = useState<'idle' | 'voicing' | 'playing'>('idle');
  const audio = useRef<HTMLAudioElement | null>(null);
  const [app, setApp] = useState(false);
  useEffect(() => setApp(Boolean(desktop()?.narrate)), []);

  const stop = () => {
    const a = audio.current;
    audio.current = null;
    if (a) {
      a.pause();
      URL.revokeObjectURL(a.src);
    }
    setState('idle');
  };
  // A new entry, or the codex closing, stops the reading.
  useEffect(() => stop, [entryKey]);

  if (!app || !text) return null;
  if (!hasKey) {
    return (
      <button
        className="cx-read off"
        title="Add an ElevenLabs key in Settings → API keys to hear entries read aloud"
        onClick={() => toast({ kind: 'warn', head: 'Reading aloud needs an ElevenLabs key', body: 'Add one in Settings → API keys. Each entry is voiced once and kept; ElevenLabs bills by the character.' })}
      >
        Read aloud
      </button>
    );
  }

  const play = async () => {
    if (state !== 'idle') return stop();
    setState('voicing');
    try {
      const blob = await narrationAudio(entryKey, text);
      const a = new Audio(URL.createObjectURL(blob));
      audio.current = a;
      a.onended = stop;
      await a.play();
      setState('playing');
    } catch (e) {
      stop();
      toast({ kind: 'error', head: 'Could not read the entry aloud', body: ipcMessage(e) });
    }
  };

  const fresh = narrationCurrent(saved, text);
  return (
    <button className="cx-read" aria-pressed={state === 'playing'} title={fresh ? 'Play the saved reading' : `Voice this entry with ElevenLabs (${text.length.toLocaleString()} characters), then keep it`} onClick={() => void play()}>
      {state === 'voicing' ? 'Voicing… (stop)' : state === 'playing' ? '■ Stop' : '▶ Read aloud'}
    </button>
  );
}
