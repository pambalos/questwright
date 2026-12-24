import { describe, expect, it } from 'vitest';
import { NARRATION_MAX_CHARS, narrationCurrent, narrationSignature, narrationText, type Narration } from '../src/narration';

describe('codex narration', () => {
  it('reads the name as a heading, then the page', () => {
    expect(narrationText('Ash Wolf', ['A wolf with  grey fur.\n', '', 'Hunts in packs.'])).toBe('Ash Wolf.\n\nA wolf with grey fur.\n\nHunts in packs.');
  });

  it('cuts a long page at the last full sentence that fits', () => {
    const long = Array.from({ length: 400 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
    const t = narrationText('Emberfall', [long]);
    expect(t.length).toBeLessThanOrEqual(NARRATION_MAX_CHARS);
    expect(t.endsWith('is here.')).toBe(true);
    expect(narrationText('X', ['abcdefghij'.repeat(10)], 40).length).toBe(40);
  });

  it('voices an unchanged entry only once, and again when its words or voice change', () => {
    const text = narrationText('Kael', ['A ranger of the north.']);
    const n: Narration = { id: 'n1', signature: narrationSignature(text), voice: 'v', model: 'm', chars: text.length, createdAt: 0 };
    expect(narrationCurrent(n, text)).toBe(true);
    expect(narrationCurrent(n, narrationText('Kael', ['A ranger of the south.']))).toBe(false);
    expect(narrationCurrent(n, text, 'another-voice')).toBe(false);
    expect(narrationCurrent(undefined, text)).toBe(false);
  });
});
