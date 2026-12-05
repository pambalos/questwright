'use client';

import { ART_STYLES, type ArtStyleKey } from '@questwright/engine';
import { useCallback, useEffect, useState } from 'react';
import { checkAi } from '@/lib/extractor';
import { fetchLocal } from '@/lib/illustrator';
import { buildsFor, gb, LOCAL_MODELS, LOCAL_TEXT_MODELS, modelBytes, RUNTIME, TEXT_RUNTIME, type Hardware, type LocalStatus, type RuntimeBuild } from '@/lib/local-catalog';
import { duration, gpuSpeed, imageFit, ramBandwidth, recommendedImage, recommendedText, textFit, usableGpu, VERDICT_LABEL, type Verdict } from '@/lib/local-fit';
import { useStudio } from '@/lib/store';

type Act = (action: 'install' | 'uninstall' | 'cancel' | 'use' | 'bench', id: string | null, opts?: { kind?: 'image' | 'text'; build?: RuntimeBuild['id'] }) => Promise<void>;

function Bar({ job }: { job: LocalStatus['jobs'][string] }) {
  const pct = job.total ? Math.min(100, (job.done / job.total) * 100) : 0;
  return (
    <div className="lm-progress">
      <div className="lm-bar"><i style={{ width: `${pct}%` }} /></div>
      <small>{job.error ? job.error : `${gb(job.done)} of ${job.total ? gb(job.total) : '…'}${job.file ? ` · ${job.file}` : ''}`}</small>
    </div>
  );
}

/** What this computer has to run models with. */
function ThisComputer({ hw, freeGB }: { hw: Hardware; freeGB: number | null }) {
  const gpu = usableGpu(hw);
  const sp = gpu ? gpuSpeed(gpu) : null;
  if (gpu?.vendor === 'apple')
    return (
      <dl className="lm-hw" aria-label="This computer">
        <div>
          <dt>Chip</dt>
          <dd>
            {gpu.name} <small>· {hw.cpu.threads} cores · ~{Math.round(sp!.bandwidth)} GB/s{sp!.known ? '' : ', estimated'}</small>
          </dd>
        </div>
        <div>
          <dt>Memory</dt>
          <dd>
            <b>{hw.ramGB} GB</b> shared, up to <b>{gpu.vramGB} GB</b> for the graphics <small>({hw.freeRamGB} GB free now)</small>
          </dd>
        </div>
        {freeGB !== null && (
          <div>
            <dt>Disk</dt>
            <dd>{freeGB} GB free</dd>
          </div>
        )}
      </dl>
    );
  return (
    <dl className="lm-hw" aria-label="This computer">
      <div>
        <dt>Graphics card</dt>
        <dd>
          {gpu ? (
            <>
              {gpu.name} · <b>{gpu.vramGB} GB</b>
              {gpu.freeGB !== undefined && <small> ({gpu.freeGB} GB free now)</small>}
              {sp && <small> · ~{Math.round(sp.bandwidth)} GB/s{sp.known ? '' : ', estimated'}</small>}
            </>
          ) : (
            <>{hw.gpu ? `${hw.gpu.name} (shares system memory)` : 'None found'}<small> · models run on the processor</small></>
          )}
        </dd>
      </div>
      <div>
        <dt>Memory</dt>
        <dd>
          <b>{hw.ramGB} GB</b>
          {hw.ram && <> {hw.ram.kind ?? ''}{hw.ram.mts ? `-${hw.ram.mts}` : ''}</>} <small>({hw.freeRamGB} GB free now) · ~{Math.round(ramBandwidth(hw))} GB/s</small>
        </dd>
      </div>
      <div>
        <dt>Processor</dt>
        <dd>{hw.cpu.name} <small>· {hw.cpu.threads} threads</small></dd>
      </div>
      {freeGB !== null && (
        <div>
          <dt>Disk</dt>
          <dd>{freeGB} GB free</dd>
        </div>
      )}
    </dl>
  );
}

/** How a model would run here: a verdict, memory needed against what there is, and speed. */
function Fit({ verdict, why, memory, speed, measured }: { verdict: Verdict; why: string; memory: { need: number; have: number; label: string }; speed: string; measured?: string }) {
  const pct = Math.min(100, (memory.need / Math.max(0.1, memory.have)) * 100);
  return (
    <div className={`lm-fit ${verdict}`}>
      <div className="lm-fit-h">
        <span className="lm-verdict">{VERDICT_LABEL[verdict]}</span>
        <span>{measured ? <b>{measured}</b> : speed}</span>
      </div>
      <div className="lm-mem" title={`${memory.need.toFixed(1)} GB needed; ${memory.have} GB ${memory.label}`}>
        <i style={{ width: `${pct}%` }} className={memory.need > memory.have ? 'over' : ''} />
      </div>
      <small>
        Needs {memory.need.toFixed(1)} of {memory.have} GB {memory.label}. {why}
        {measured && ` Estimated ${speed}.`}
      </small>
    </div>
  );
}

function RuntimeRow({ name, blurb, rt, job, builds, hw, onInstall, onRemove, onCancel }: {
  name: string;
  blurb: string;
  rt: LocalStatus['runtime'];
  job?: LocalStatus['jobs'][string];
  builds: RuntimeBuild[];
  hw: Hardware;
  onInstall(b: RuntimeBuild['id']): void;
  onRemove(): void;
  onCancel(): void;
}) {
  const [confirm, setConfirm] = useState(false);
  const gpu = usableGpu(hw);
  const best = gpu?.vendor === 'apple' ? 'metal' : gpu?.vendor === 'nvidia' ? 'cuda' : gpu ? 'vulkan' : 'cpu';
  return (
    <div className="lm-runtime">
      <div>
        <b>{name}</b>
        <small>{blurb}{rt.installed ? ` · ${rt.build?.toUpperCase()} build${rt.version ? ` ${rt.version}` : ''}` : ''}. Needed once.</small>
      </div>
      {job && !job.error ? (
        <>
          <Bar job={job} />
          <button className="mini" onClick={onCancel}>Cancel</button>
        </>
      ) : rt.installed ? (
        confirm ? (
          <span className="lm-confirm">Remove it? <button className="mini" onClick={() => { setConfirm(false); onRemove(); }}>Remove</button><button className="mini" onClick={() => setConfirm(false)}>Keep</button></span>
        ) : (
          <><span className="key-state on">Installed</span><button className="mini" onClick={() => setConfirm(true)}>Uninstall</button></>
        )
      ) : (
        <>
          {job?.error && <small className="err">{job.error}</small>}
          {!builds.length && <small className="sub">Not available for this computer yet.</small>}
          {builds
            .filter((b) => b.id !== 'cuda' || gpu?.vendor === 'nvidia')
            .sort((a, b) => Number(b.id === best) - Number(a.id === best))
            .map((b, i) => (
              <button key={b.id} className={`mini${i === 0 ? ' go' : ''}`} title={b.label} onClick={() => onInstall(b.id)}>
                {i === 0 ? 'Install' : 'Or'} {b.label} · {gb(b.bytes + (b.extras ?? []).reduce((n, x) => n + x.bytes, 0))}
              </button>
            ))}
        </>
      )}
    </div>
  );
}

/** Where memory comes from for a model of this size: the card when it fits there, otherwise card and RAM together. */
function memoryFor(need: number, hw: Hardware) {
  const gpu = usableGpu(hw);
  // A Mac has one memory: the graphics' share when it fits there, otherwise all of it.
  if (gpu?.vendor === 'apple') return need <= gpu.vramGB ? { need, have: gpu.vramGB, label: 'the graphics may use' } : { need, have: hw.ramGB, label: 'of shared memory' };
  if (gpu && need <= gpu.vramGB) return { need, have: gpu.vramGB, label: 'on the graphics card' };
  return { need, have: (gpu?.vramGB ?? 0) + hw.ramGB, label: gpu ? `between the ${gpu.vramGB} GB card and ${hw.ramGB} GB of RAM` : 'of RAM' };
}

/** Install, remove and choose models that read and paint on this computer. */
export function LocalModels() {
  const accessCode = useStudio((s) => s.accessCode);
  const images = useStudio((s) => s.images);
  const setImages = useStudio((s) => s.setImageSettings);
  const [status, setStatus] = useState<LocalStatus | null>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [benching, setBenching] = useState<string | null>(null);

  const refresh = useCallback(async () => setStatus(await fetchLocal(accessCode)), [accessCode]);
  useEffect(() => void refresh(), [refresh]);
  // Follow downloads while any are running.
  const running = status ? Object.values(status.jobs).some((j) => !j.error) : false;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void refresh(), 1000);
    return () => clearInterval(t);
  }, [running, refresh]);

  const act: Act = async (action, id, opts = {}) => {
    setError('');
    setConfirm(null);
    if (action === 'bench') setBenching(id);
    const res = await fetch('/api/local', { method: 'POST', headers: { 'content-type': 'application/json', 'x-qw-access': accessCode }, body: JSON.stringify({ action, id, kind: opts.kind, build: opts.build }) });
    const data = (await res.json().catch(() => ({}))) as LocalStatus & { error?: string };
    if (!res.ok) setError(data.error ?? 'That did not work.');
    setBenching(null);
    await refresh();
    if (action === 'uninstall' && opts.kind !== 'text' && images.localModel === id) setImages({ localModel: undefined });
    // The model that reads the book may have changed.
    if (action === 'use' || (action === 'uninstall' && opts.kind === 'text') || id === 'text-runtime') void checkAi(accessCode);
  };

  if (!status) return null;
  if (!status.available)
    return (
      <section>
        <h3>Local models</h3>
        <p className="note">Local models run on your own computer, in the Questwright desktop app. They are not available on a shared server.</p>
      </section>
    );

  const hw = status.hardware;
  const disk = (bytes: number, have: number) => status.freeGB !== null && status.freeGB * 1024 ** 3 < bytes - have;
  const bestText = recommendedText(LOCAL_TEXT_MODELS, hw);
  const bestImage = recommendedImage(LOCAL_MODELS, hw);
  const text = status.text;

  const uninstall = (key: string, bytes: number, onYes: () => void) =>
    confirm === key ? (
      <span className="lm-confirm">Delete {gb(bytes)}? <button className="mini" onClick={onYes}>Delete</button><button className="mini" onClick={() => setConfirm(null)}>Keep</button></span>
    ) : (
      <button className="mini" onClick={() => setConfirm(key)}>Uninstall</button>
    );

  return (
    <section>
      <h3>Local models</h3>
      <p className="note">Read and paint for free on your own computer. Models are large downloads from public sources; nothing about your book leaves the computer when they run.</p>
      <ThisComputer hw={hw} freeGB={status.freeGB} />
      <p className="note">Speeds below are estimates from this hardware until you try a model; then they show what it measured.</p>

      <h4>Reading and writing</h4>
      <p className="note">
        A local language model can take Claude&apos;s place: reading paragraphs, writing codex entries, cards, summaries and painting briefs. It is free and private, but even the best of these
        misses more than Claude does. Now reading with: <b>{text.using ? LOCAL_TEXT_MODELS.find((m) => m.id === text.using)?.name : 'Claude'}</b>
        {text.using && <> <button className="mini" onClick={() => void act('use', null)}>Go back to Claude</button></>}
      </p>
      <RuntimeRow
        name={TEXT_RUNTIME.name}
        blurb="The engine that runs language models; it splits a model between the graphics card and RAM as needed"
        rt={text.runtime}
        job={status.jobs['text-runtime']}
        builds={buildsFor(TEXT_RUNTIME.builds, status.platform, status.arch)}
        hw={hw}
        onInstall={(b) => void act('install', 'text-runtime', { build: b })}
        onRemove={() => void act('uninstall', 'text-runtime')}
        onCancel={() => void act('cancel', 'text-runtime')}
      />
      <div className="lm-cards">
        {LOCAL_TEXT_MODELS.map((m) => {
          const st = text.models[m.id];
          const job = status.jobs[m.id];
          const using = text.using === m.id;
          const bench = st?.bench;
          // Once measured, the verdict and batch time go by the measured speed
          const fit = textFit(m, hw, undefined, bench?.tps);
          return (
            <article key={m.id} className={`lm-card${st?.installed ? ' installed' : ''}${using ? ' sel' : ''}`}>
              <header>
                <b>{m.name}</b>
                <span className="sub">{m.family}</span>
                {bestText === m.id && <span className="lm-rec">Best for this computer</span>}
              </header>
              <small>{m.blurb}</small>
              <div className="lm-tags">
                <span title="How well it reads a book; Claude would be five">Reading {'●'.repeat(m.quality)}{'○'.repeat(5 - m.quality)}</span>
              </div>
              <Fit
                verdict={fit.verdict}
                why={fit.why}
                memory={memoryFor(fit.needGB, hw)}
                speed={`${bench ? '' : '~'}${Math.round(fit.tps)} tokens/s · a batch of paragraphs in ~${duration(fit.batchSeconds)}`}
                measured={bench ? `${bench.tps} tokens/s measured` : undefined}
              />
              <div className="lm-facts">
                <span>{gb(m.file.bytes)}</span>
                <span>{m.license}</span>
              </div>
              {job && !job.error ? (
                <div className="lm-acts"><Bar job={job} /><button className="mini" onClick={() => void act('cancel', m.id)}>Cancel</button></div>
              ) : st?.installed ? (
                <div className="lm-acts">
                  {using ? <span className="key-state on">Reading with this</span> : <button className="mini go" disabled={!text.runtime.installed} onClick={() => void act('use', m.id)}>Use for reading</button>}
                  <button className="mini" disabled={!text.runtime.installed || benching !== null} onClick={() => void act('bench', m.id)} title="Loads the model and times a short piece of writing">
                    {benching === m.id ? 'Testing…' : bench ? 'Test again' : 'Test speed'}
                  </button>
                  {uninstall(`text:${m.id}`, st.bytesOnDisk, () => void act('uninstall', m.id, { kind: 'text' }))}
                </div>
              ) : (
                <div className="lm-acts">
                  {job?.error && <small className="err">{job.error}</small>}
                  {!!st?.bytesOnDisk && <small className="sub">{gb(st.bytesOnDisk)} downloaded so far</small>}
                  <button className={`mini${fit.verdict === 'no-fit' ? '' : ' go'}`} disabled={disk(m.file.bytes, st?.bytesOnDisk ?? 0)} onClick={() => void act('install', m.id, { kind: 'text' })}>
                    {st?.bytesOnDisk ? 'Resume install' : `Install · ${gb(m.file.bytes)}`}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>

      <h4>Painting</h4>
      <RuntimeRow
        name={RUNTIME.name}
        blurb="The engine that runs the painting models"
        rt={status.runtime}
        job={status.jobs.runtime}
        builds={buildsFor(RUNTIME.builds, status.platform, status.arch)}
        hw={hw}
        onInstall={(b) => void act('install', 'runtime', { build: b })}
        onRemove={() => void act('uninstall', 'runtime')}
        onCancel={() => void act('cancel', 'runtime')}
      />
      <div className="lm-cards">
        {LOCAL_MODELS.map((m) => {
          const st = status.models[m.id];
          const job = status.jobs[m.id];
          const installed = st?.installed;
          const fit = imageFit(m, hw);
          const using = images.provider === 'local' && images.localModel === m.id;
          const gpu = usableGpu(hw);
          return (
            <article key={m.id} className={`lm-card${installed ? ' installed' : ''}${using ? ' sel' : ''}`}>
              <header>
                <b>{m.name}</b>
                <span className="sub">{m.family}</span>
                {bestImage === m.id && <span className="lm-rec">Best for this computer</span>}
              </header>
              <small>{m.blurb}</small>
              <div className="lm-tags">
                {m.goodAt.map((k) => <span key={k}>{ART_STYLES[k as ArtStyleKey]?.label ?? k}</span>)}
              </div>
              <Fit
                verdict={fit.verdict}
                why={fit.why}
                memory={gpu ? { need: m.vram, have: gpu.vramGB, label: gpu.vendor === 'apple' ? 'the graphics may use' : 'on the graphics card' } : { need: modelBytes(m) / 1024 ** 3, have: hw.ramGB, label: 'of RAM' }}
                speed={`~${duration(fit.seconds)} a painting`}
                measured={st?.lastSeconds ? `Last painting took ${duration(st.lastSeconds)}` : undefined}
              />
              <div className="lm-facts">
                <span>{gb(modelBytes(m))}</span>
                <span title={m.commercial ? 'You may use what it paints commercially.' : 'Personal and non-commercial use only.'}>{m.license}{m.commercial ? '' : ' · non-commercial'}</span>
              </div>
              {job && !job.error ? (
                <div className="lm-acts"><Bar job={job} /><button className="mini" onClick={() => void act('cancel', m.id)}>Cancel</button></div>
              ) : installed ? (
                <div className="lm-acts">
                  {using ? <span className="key-state on">Painting with this</span> : <button className="mini go" disabled={!status.runtime.installed} onClick={() => setImages({ provider: 'local', localModel: m.id })}>Use</button>}
                  {uninstall(m.id, st?.bytesOnDisk ?? 0, () => void act('uninstall', m.id))}
                </div>
              ) : (
                <div className="lm-acts">
                  {job?.error && <small className="err">{job.error}</small>}
                  {!!st?.bytesOnDisk && <small className="sub">{gb(st.bytesOnDisk)} downloaded so far</small>}
                  <button className={`mini${fit.verdict === 'no-fit' ? '' : ' go'}`} disabled={disk(modelBytes(m), st?.bytesOnDisk ?? 0)} onClick={() => void act('install', m.id)}>
                    {st?.bytesOnDisk ? 'Resume install' : `Install · ${gb(modelBytes(m))}`}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
      {error && <p className="err">{error}</p>}
      <p className="note">Files are kept in {status.dir}.</p>
    </section>
  );
}
