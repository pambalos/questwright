'use client';

import { useState, type ReactNode } from 'react';
import { desktop } from '@/lib/desktop';
import { PROVIDERS, type ImageProvider } from '@/lib/image-providers';
import { useStudio } from '@/lib/store';

/** Desktop only: Electron has no window.prompt, so the key is entered here. With `service`, the key is for an image service, or ElevenLabs. */
export function ApiKeyDialog({ hasKey, onClose, service }: { hasKey: boolean; onClose: () => void; service?: ImageProvider | 'elevenlabs' }) {
  if (service === 'elevenlabs') return <VoiceKeyDialog hasKey={hasKey} onClose={onClose} />;
  return <KeyDialog hasKey={hasKey} onClose={onClose} service={service} />;
}

/** The ElevenLabs key: kept by the desktop app, which reads entries aloud with it. No server restart is needed. */
function VoiceKeyDialog({ hasKey, onClose }: { hasKey: boolean; onClose: () => void }) {
  const setVoiceKey = useStudio((s) => s.setVoiceKey);
  return (
    <KeyForm
      title="ElevenLabs API key"
      placeholder="sk_…"
      label="ElevenLabs API key"
      hasKey={hasKey}
      onClose={onClose}
      save={async (value) => {
        await desktop()!.setVoiceKey!(value);
        setVoiceKey(Boolean(value));
        onClose();
      }}
    >
      <p>
        ElevenLabs reads codex entries aloud in a narrator voice. The key is stored encrypted on this computer and only sent to ElevenLabs. Readings are billed to your
        ElevenLabs account by the character; each entry is voiced once and kept until its page changes.
      </p>
      <p>
        Create a key at{' '}
        <a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noreferrer">
          elevenlabs.io
        </a>
        , with text to speech access.
      </p>
    </KeyForm>
  );
}

function KeyDialog({ hasKey, onClose, service }: { hasKey: boolean; onClose: () => void; service?: ImageProvider }) {
  const info = service ? PROVIDERS[service] : undefined;
  return (
    <KeyForm
      title={info ? `${info.company} API key` : hasKey ? 'Anthropic API key' : 'Add your Anthropic API key'}
      placeholder={info?.keyHint ?? 'sk-ant-…'}
      label={`${info?.company ?? 'Anthropic'} API key`}
      hasKey={hasKey}
      onClose={onClose}
      busyLabel="Starting…"
      save={async (value) => {
        if (service) await desktop()!.setImageKey!(service, value);
        else await desktop()!.setApiKey(value);
        window.location.reload();
      }}
    >
      {info ? (
        <>
          <p>
            {info.label} paints the illustrations in the codex. The key is stored encrypted on this computer and only sent to {info.company}. Paintings are billed to
            your {info.company} account, about ${info.cost.final.toFixed(2)} each at full quality.
          </p>
          <p>
            Create a key at{' '}
            <a href={info.keyUrl} target="_blank" rel="noreferrer">
              {new URL(info.keyUrl).host}
            </a>
            {service === 'gemini' ? ', on a project with billing turned on (image models have no free tier).' : '.'}
          </p>
        </>
      ) : (
        <>
          <p>
            With a key, Claude reads each paragraph you write or paste and tracks characters, items and changes that are not in system boxes. The key is stored
            encrypted on this computer and only sent to Anthropic.
          </p>
          <p>
            {hasKey
              ? 'Remove the key to read with your Claude subscription instead, through Claude Code on this computer.'
              : 'Without a key, Questwright reads with your Claude subscription through Claude Code on this computer, when Claude Code is installed and signed in. That shares your plan’s usage limits.'}
          </p>
        </>
      )}
    </KeyForm>
  );
}

/** The key entry form every service shares: what the key is for, the field, and save, remove or cancel. */
function KeyForm({
  title,
  placeholder,
  label,
  hasKey,
  onClose,
  save: store,
  busyLabel = 'Saving…',
  children,
}: {
  title: string;
  placeholder: string;
  label: string;
  hasKey: boolean;
  onClose: () => void;
  /** Saves the key, or with null removes it. */
  save: (value: string | null) => Promise<void>;
  busyLabel?: string;
  children: ReactNode;
}) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (value: string | null) => {
    setBusy(true);
    setError('');
    try {
      await store(value);
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Try again.');
      setBusy(false);
    }
  };

  return (
    <div className="modal" role="presentation" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form
        className="dlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="key-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) void save(key.trim());
        }}
      >
        <h2 id="key-title">{title}</h2>
        {children}
        <input
          className="key-input"
          type="password"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          aria-label={label}
          value={key}
          disabled={busy}
          onChange={(e) => setKey(e.target.value)}
        />
        {error && <p className="err">{error}</p>}
        <div className="acts">
          {hasKey && <button type="button" disabled={busy} onClick={() => void save(null)}>Remove key</button>}
          <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="go" disabled={busy || !key.trim()}>{busy ? busyLabel : 'Save key'}</button>
        </div>
      </form>
    </div>
  );
}
