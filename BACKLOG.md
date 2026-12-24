# Backlog

Ideas agreed on but not started yet.

## Voice and narration (ElevenLabs)

ElevenLabs' strength is audio, through a proper developer API; their image tools only resell other companies' models, so illustrations go straight to the image providers instead.

Done:

- **Setup:** an ElevenLabs API key in Settings → API keys (desktop app only), stored encrypted like the other provider keys. Only the desktop main process reads it and calls ElevenLabs; the server never gets it, so saving it needs no restart.
- **Codex narration:** a "Read aloud" button on codex entries reads the entry's name and page in a stock narrator voice (`NARRATOR_VOICE` in `packages/engine/src/narration.ts`). Without a key the button says how to add one; in the browser build it is hidden.
- **Caching:** each reading's MP3 is kept in IndexedDB, and the book records a signature of the text, voice and model it was voiced from (like illustration signatures). An unchanged entry plays its saved reading; a rewritten one is voiced again and the old audio dropped.

Still to do:

- **Character voices:** design a voice for each main character from the traits in the memory graph, and play their collected "said" quotes in it (reuse the narration cache, keyed per quote).
- **System messages:** a short chime and a narrated reading of system boxes.
- **Narrator choice:** let the author pick the narrator voice in Settings (the signature already includes the voice, so changing it re-voices on the next play).
