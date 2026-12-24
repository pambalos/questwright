/** Present only when the app runs inside the Questwright desktop shell. */
export interface DesktopBridge {
  hasApiKey(): Promise<boolean>;
  setApiKey(key: string | null): Promise<boolean>;
  /** Saves (or with null, removes) the key for an image service, and restarts the server with it. */
  setImageKey?(service: string, key: string | null): Promise<boolean>;
  /** Whether an ElevenLabs key is saved, for reading codex entries aloud. */
  hasVoiceKey?(): Promise<boolean>;
  /** Saves (or with null, removes) the ElevenLabs key. */
  setVoiceKey?(key: string | null): Promise<boolean>;
  /** Reads text aloud through ElevenLabs, from the main process; resolves to MP3 audio. */
  narrate?(text: string, voice: string, model: string): Promise<Uint8Array>;
  info(): Promise<{ version: string; platform: string; keyEncrypted: boolean }>;
  /** Shows a character in Questwright Studio; with `launch`, starts the studio if it is not running. Resolves to an error message, or null. */
  openStudio?(characterJson: string, launch: boolean): Promise<string | null>;
}

export function desktop(): DesktopBridge | undefined {
  return typeof window === 'undefined' ? undefined : (window as unknown as { questwrightDesktop?: DesktopBridge }).questwrightDesktop;
}
