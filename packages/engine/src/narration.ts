/**
 * Codex narration: an entry read aloud in a narrator voice by ElevenLabs.
 * Audio is large, so like paintings it lives outside the project; the project
 * keeps which version was voiced and what it was voiced from, so an entry
 * that has not changed is only voiced once.
 */

/** The narrator: one of ElevenLabs' stock voices (a warm, measured storyteller), and the model that reads. */
export const NARRATOR_VOICE = 'JBFqnCBsd6RMkjVDRZzb';
export const NARRATION_MODEL = 'eleven_multilingual_v2';

/** ElevenLabs reads up to 10,000 characters a request on this model; entries are kept well under, which also caps the cost of one reading. */
export const NARRATION_MAX_CHARS = 5000;

export interface Narration {
  /** Where the audio is kept, outside the project. */
  id: string;
  /** What was read and how; see `narrationSignature`. */
  signature: string;
  voice: string;
  model: string;
  /** Characters sent, which is what ElevenLabs bills by. */
  chars: number;
  createdAt: number;
}

/**
 * What the narrator reads: the entry's name as a heading, then its page. Text
 * past the limit is cut at the last full sentence that fits.
 */
export function narrationText(name: string, paragraphs: string[], max = NARRATION_MAX_CHARS): string {
  const body = paragraphs.map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const text = [`${name.trim()}.`, ...body].join('\n\n');
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('.\n'));
  return (end > max / 2 ? cut.slice(0, end + 1) : cut).trim();
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** What a reading depends on: the words, the voice and the model. Any change means a new version is due. */
export const narrationSignature = (text: string, voice = NARRATOR_VOICE, model = NARRATION_MODEL): string => hash(`${voice}\n${model}\n${text}`);

/** The stored reading still matches the entry, so it can be played instead of voiced again. */
export const narrationCurrent = (n: Narration | undefined, text: string, voice = NARRATOR_VOICE, model = NARRATION_MODEL): n is Narration =>
  Boolean(n && n.signature === narrationSignature(text, voice, model));
