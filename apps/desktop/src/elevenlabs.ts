/**
 * ElevenLabs text to speech, called from the desktop main process only: the
 * key is read there and sent nowhere but api.elevenlabs.io. No Electron
 * imports, so it can be tested against a mocked fetch.
 */

export const ELEVENLABS_API = 'https://api.elevenlabs.io';
/** Longest text one request may carry (the engine keeps codex readings well under this). */
export const MAX_SPEECH_CHARS = 10_000;

export class SpeechError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'SpeechError';
  }
}

export interface SpeechJob {
  text: string;
  voice: string;
  model: string;
}

export const validVoice = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9]{8,40}$/.test(v);
export const validModel = (m: unknown): m is string => typeof m === 'string' && /^[a-z0-9_]{3,60}$/.test(m);

/** Checks a request from the window before anything is sent. */
export function speechJob(text: unknown, voice: unknown, model: unknown): SpeechJob {
  if (typeof text !== 'string' || !text.trim()) throw new SpeechError('There is nothing to read.', 400);
  if (text.length > MAX_SPEECH_CHARS) throw new SpeechError('That entry is too long to read aloud in one go.', 400);
  if (!validVoice(voice) || !validModel(model)) throw new SpeechError('That is not an ElevenLabs voice.', 400);
  return { text, voice, model };
}

/** The author's words for what went wrong, from ElevenLabs' error body. */
function explain(status: number, body: string): string {
  let detail: { status?: string; message?: string } | string | undefined;
  try {
    detail = (JSON.parse(body) as { detail?: { status?: string; message?: string } | string }).detail;
  } catch {
    /* not JSON */
  }
  const code = typeof detail === 'object' ? detail?.status : undefined;
  if (code === 'quota_exceeded') return 'Your ElevenLabs account is out of characters for this month.';
  if (code === 'voice_not_found') return 'The narrator voice was not found on ElevenLabs.';
  if (status === 401 || code === 'invalid_api_key') return 'ElevenLabs did not accept the key. Check it in Settings → API keys.';
  if (status === 429) return 'ElevenLabs is busy or the account is at its limit. Try again in a minute.';
  const msg = typeof detail === 'string' ? detail : detail?.message;
  return msg ? `ElevenLabs: ${msg.slice(0, 300)}` : `ElevenLabs answered ${status}.`;
}

/** Reads the text in the voice, and resolves to MP3 audio. */
export async function speak(key: string, job: SpeechJob, fetchFn: typeof fetch = fetch, timeoutMs = 120_000): Promise<Uint8Array> {
  const url = `${ELEVENLABS_API}/v1/text-to-speech/${encodeURIComponent(job.voice)}?output_format=mp3_44100_128`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify({ text: job.text, model_id: job.model }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new SpeechError(explain(res.status, await res.text().catch(() => '')), res.status === 401 || res.status === 429 ? res.status : 502);
  const audio = new Uint8Array(await res.arrayBuffer());
  if (!audio.length) throw new SpeechError('ElevenLabs sent back no audio.', 502);
  return audio;
}
