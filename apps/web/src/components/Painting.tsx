'use client';
/* eslint-disable @next/next/no-img-element -- paintings are local blob: URLs, which next/image cannot optimise */

import { ART_STYLES, type CompendiumEntry, type WorldState } from '@questwright/engine';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { PROVIDERS } from '@/lib/image-providers';
import { iconKey, illustrate, paintedBy, stale, useImage, usePainter } from '@/lib/illustrator';
import { localModel } from '@/lib/local-catalog';
import { useStudio } from '@/lib/store';

const NONE: string[] = [];

/** The approved painting of an entry as an <img>, or `fallback` when it has none. */
export function Painted({ entryKey, fallback, className }: { entryKey: string; fallback: ReactNode; className?: string }) {
  const id = useStudio((s) => s.project.illustrations?.[entryKey]?.approved);
  const url = useImage(id);
  return url ? <img className={className ?? 'painted'} src={url} alt="" /> : <>{fallback}</>;
}

/**
 * A character's round face on their tab: their painted face icon, else their
 * portrait cropped to the face, else `fallback` (the drawn figure).
 */
export function CharacterFace({ characterId, fallback }: { characterId: string; fallback: ReactNode }) {
  const face = useStudio((s) => s.project.illustrations?.[iconKey(`char:${characterId}`)]?.approved);
  const portrait = useStudio((s) => s.project.illustrations?.[`char:${characterId}`]?.approved);
  const url = useImage(face ?? portrait);
  return url ? (
    <span className={`face${face ? '' : ' from-portrait'}`}>
      <img src={url} alt="" />
    </span>
  ) : (
    <>{fallback}</>
  );
}

/**
 * A character's figure on their sheet: the 3D figure, or their approved
 * painting when the author prefers portraits. A switch on the figure flips
 * between them once a painting exists.
 */
export function SheetFigure({ characterId, name, figure }: { characterId: string; name: string; figure: ReactNode }) {
  const id = useStudio((s) => s.project.illustrations?.[`char:${characterId}`]?.approved);
  const url = useImage(id);
  const portraits = useStudio((s) => s.portraits);
  const setPortraits = useStudio((s) => s.setPortraits);
  const show = portraits && url;
  const [fill, setFill] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  // Fill the box only when the painting is nearly the box's shape (trimming a sliver); otherwise show it whole.
  const fit = useCallback(() => {
    const img = imgRef.current;
    const box = img?.parentElement?.getBoundingClientRect();
    if (!img || !box?.width || !box.height || !img.naturalWidth) return;
    const ratio = img.naturalWidth / img.naturalHeight / (box.width / box.height);
    setFill(ratio > 0.88 && ratio < 1.14);
  }, []);
  useEffect(() => {
    const box = imgRef.current?.parentElement;
    if (!box) return;
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [fit, show]);
  return (
    <>
      {show ? (
        <div className="sheet-portrait">
          {/* A painting near the box's own shape fills it (trimming a sliver); a much taller one is shown whole. */}
          <img ref={imgRef} src={url} alt={`Painting of ${name}`} className={fill ? 'fill' : ''} onLoad={fit} />
        </div>
      ) : (
        figure
      )}
      {!show && <PortraitInset characterId={characterId} name={name} />}
      {url && (
        <div className="fig-switch" role="group" aria-label="Show">
          <button aria-pressed={!show} onClick={() => setPortraits(false)}>3D</button>
          <button aria-pressed={Boolean(show)} onClick={() => setPortraits(true)}>Painting</button>
        </div>
      )}
    </>
  );
}

/** A small painted portrait over a character's 3D figure; opens their codex page. */
export function PortraitInset({ characterId, name }: { characterId: string; name: string }) {
  const key = `char:${characterId}`;
  const id = useStudio((s) => s.project.illustrations?.[key]?.approved);
  const openCodex = useStudio((s) => s.setCodexOpen);
  const url = useImage(id);
  const painting = useStudio((s) => s.painting.includes(key));
  const painter = usePainter();
  if (!url)
    return (
      <button
        className="paint-inset"
        disabled={painting || !painter.ready}
        title={painter.ready ? `Paint ${name} with ${painter.label}` : `${painter.hint} to paint`}
        onClick={() => void illustrate(key)}
      >
        {painting ? 'Painting…' : 'Illustrate'}
      </button>
    );
  return (
    <button className="portrait-inset" title={`${name}'s painting: open in the codex`} onClick={() => openCodex(key)}>
      <img src={url} alt={`Painting of ${name}`} />
      {painting && <span className="inset-busy">Painting…</span>}
    </button>
  );
}

function Thumb({ id, on, approved, onClick }: { id: string; on: boolean; approved: boolean; onClick(): void }) {
  const url = useImage(id);
  return (
    <button className={`pt-thumb${on ? ' on' : ''}`} aria-pressed={on} title={approved ? 'Approved version' : 'Show this version'} onClick={onClick}>
      {url ? <img src={url} alt="" /> : <span className="ph" />}
      {approved && <i aria-hidden="true">★</i>}
    </button>
  );
}

/**
 * The codex portrait as a painting: the approved version (or one picked from
 * the gallery), a button to paint it, and what to do with each version.
 * `figure` is shown while there is no painting.
 */
export function PaintingPanel({ entry, state, figure }: { entry: CompendiumEntry; state: WorldState; figure: ReactNode }) {
  const set = useStudio((s) => s.project.illustrations?.[entry.key]);
  const project = useStudio((s) => s.project);
  const styleRefs = useStudio((s) => s.project.styleRefs) ?? NONE;
  const painting = useStudio((s) => s.painting.includes(entry.key));
  const painter = usePainter();
  const approve = useStudio((s) => s.approveIllustration);
  const remove = useStudio((s) => s.deleteIllustration);
  const toggleStyle = useStudio((s) => s.toggleStyleRef);
  const [picked, setPicked] = useState<string | null>(null);
  const [showFigure, setShowFigure] = useState(false);

  const versions = set?.versions ?? [];
  const shown = versions.find((v) => v.id === picked) ?? versions.find((v) => v.id === set?.approved) ?? versions.at(-1);
  const url = useImage(shown?.id);
  const outdated = versions.length > 0 && stale(project, state, entry);

  return (
    <div className="pt">
      <div className="cx-figure">
        {shown && !showFigure ? (
          <figure className="pt-frame">
            {url ? <img src={url} alt={shown.caption} /> : <span className="ph" />}
            <figcaption>
              {shown.caption}
              <small className="pt-by">{paintedBy(shown)}{shown.style ? ` · ${ART_STYLES[shown.style].label}` : ''}</small>
            </figcaption>
          </figure>
        ) : (
          figure
        )}
        {painting && <div className="pt-busy" role="status">Painting…</div>}
      </div>
      <div className="pt-bar">
        <button
          className="pt-paint"
          disabled={painting || !painter.ready}
          title={painter.ready ? `${painter.label}${painter.cost ? `, about $${painter.cost.toFixed(2)}` : ', free on this computer'}` : painter.hint}
          onClick={() => {
            setPicked(null);
            setShowFigure(false);
            void illustrate(entry.key);
          }}
        >
          {painting ? 'Painting…' : versions.length ? (outdated ? 'Paint the new look' : 'Paint again') : 'Illustrate'}
        </button>
        {versions.length > 0 && figure && (
          <button className="mini" onClick={() => setShowFigure(!showFigure)}>{showFigure ? 'Show painting' : 'Show figure'}</button>
        )}
        {!painter.ready && <span className="cx-muted">{painter.hint} to paint.</span>}
        {outdated && !painting && <span className="cx-muted">The look has changed since this was painted.</span>}
      </div>
      {versions.length > 0 && !showFigure && shown && (
        <>
          <div className="pt-gallery" role="group" aria-label="Versions">
            {versions.map((v) => (
              <Thumb key={v.id} id={v.id} on={v.id === shown.id} approved={v.id === set?.approved} onClick={() => setPicked(v.id)} />
            ))}
          </div>
          <div className="pt-acts">
            {shown.id !== set?.approved ? <button className="mini" onClick={() => approve(entry.key, shown.id)}>Approve this one</button> : <span className="cx-muted">Approved</span>}
            <button className="mini" aria-pressed={styleRefs.includes(shown.id)} onClick={() => toggleStyle(shown.id)}>
              {styleRefs.includes(shown.id) ? 'House style ✓' : 'Use as house style'}
            </button>
            <button className="mini" onClick={() => { remove(entry.key, shown.id); setPicked(null); }}>Delete</button>
            <span className="cx-muted pt-meta">{shown.provider === 'local' ? (localModel(shown.model)?.name ?? shown.model) : (PROVIDERS[shown.provider as keyof typeof PROVIDERS]?.label ?? shown.provider)}{shown.style ? ` · ${ART_STYLES[shown.style].label}` : ''} · {new Date(shown.createdAt).toLocaleDateString()}{shown.auto ? ' · automatic' : ''}</span>
          </div>
        </>
      )}
    </div>
  );
}
