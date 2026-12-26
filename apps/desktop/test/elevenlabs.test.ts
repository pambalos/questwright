import { describe, expect, it, vi } from 'vitest';
import { ELEVENLABS_API, MAX_SPEECH_CHARS, speak, speechJob, SpeechError } from '../src/elevenlabs';

// No real key or network: every call goes to a mocked fetch.
const KEY = 'test-key-not-real-0000';
const job = { text: 'Ash Wolf.\n\nA wolf with grey fur.', voice: 'JBFqnCBsd6RMkjVDRZzb', model: 'eleven_multilingual_v2' };

const answer = (status: number, body: BodyInit | null, type = 'application/json') => vi.fn(async () => new Response(body, { status, headers: { 'content-type': type } }));

describe('ElevenLabs text to speech', () => {
  it('posts the text to the voice with the key in its header, and returns the audio', async () => {
    const fetchFn = answer(200, new Uint8Array([0xff, 0xfb, 1, 2]), 'audio/mpeg');
    const audio = await speak(KEY, job, fetchFn as unknown as typeof fetch);
    expect([...audio]).toEqual([0xff, 0xfb, 1, 2]);
    const [url, init] = fetchFn.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe(`${ELEVENLABS_API}/v1/text-to-speech/${job.voice}?output_format=mp3_44100_128`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['xi-api-key']).toBe(KEY);
    expect(JSON.parse(init.body as string)).toEqual({ text: job.text, model_id: job.model });
    // The key goes in the header only, never the address or the body.
    expect(url).not.toContain(KEY);
    expect(init.body).not.toContain(KEY);
  });

  it('explains a refused key, an empty quota and other failures', async () => {
    const fail = (status: number, body: string) => speak(KEY, job, answer(status, body) as unknown as typeof fetch);
    await expect(fail(401, JSON.stringify({ detail: { status: 'invalid_api_key', message: 'Invalid API key' } }))).rejects.toThrow(/did not accept the key/);
    await expect(fail(401, JSON.stringify({ detail: { status: 'quota_exceeded', message: 'quota' } }))).rejects.toThrow(/out of characters/);
    await expect(fail(429, '{}')).rejects.toMatchObject({ status: 429 });
    await expect(fail(500, 'oops')).rejects.toThrow('ElevenLabs answered 500.');
    await expect(fail(422, JSON.stringify({ detail: 'text too long' }))).rejects.toThrow('ElevenLabs: text too long');
    await expect(speak(KEY, job, answer(200, new Uint8Array(), 'audio/mpeg') as unknown as typeof fetch)).rejects.toThrow(/no audio/);
  });

  it('checks requests from the window before sending anything', () => {
    expect(speechJob(job.text, job.voice, job.model)).toEqual(job);
    expect(() => speechJob('  ', job.voice, job.model)).toThrow(SpeechError);
    expect(() => speechJob('x'.repeat(MAX_SPEECH_CHARS + 1), job.voice, job.model)).toThrow(/too long/);
    expect(() => speechJob(job.text, '../../v1/user', job.model)).toThrow(/not an ElevenLabs voice/);
    expect(() => speechJob(job.text, job.voice, 'Model; drop')).toThrow(SpeechError);
  });
});
