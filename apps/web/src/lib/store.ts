'use client';

import type { JSONContent } from '@tiptap/core';
import {
  applyExtraction,
  applyLore,
  applyMerge,
  applySkim,
  flatten,
  joinManuscripts,
  splitBook,
  describeChange,
  emptyProject,
  fold,
  reconcile,
  label,
  SAMPLE,
  SAMPLE_TITLE,
  type ArtStyle,
  type ArtStyleKey,
  type Extraction,
  type ChapterStory,
  type GameCard,
  type Narrative,
  type Narration,
  type Illustration,
  type LearnedPattern,
  type Look,
  type Manuscript,
  type Project,
  type Rarity,
  type RenderStyle,
  type Skim,
} from '@questwright/engine';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { BLANK_DOC, docToManuscript, manuscriptToDoc } from './doc';
import type { ImageProvider, ImageQuality, Painter } from './image-providers';
import { idbDelete, idbGet, idbPersist, idbSet } from './idb-storage';
import { newId } from './ids';
import { ACHIEVEMENTS } from './achievements';
import { snapshot, unlockToasts, type Snapshot, type Toast } from './unlocks';

export type AiStatus = 'checking' | 'on' | 'off' | 'locked';
/** The character panel beside the editor, a slim bar of icons, or the whole work area. */
export type PanelMode = 'open' | 'mini' | 'full';
/** Where AI reading runs: an API key, or the author's Claude subscription through Claude Code. */
export interface AiBackend {
  kind: 'api' | 'claude-cli' | 'local';
  plan: string | null;
  /** Claude Code is set up but not signed in. */
  signedOut?: boolean;
  /** The model that reads, e.g. claude-opus-5-5, or a local model's id. */
  model?: string;
  /** A local model's display name. */
  modelName?: string;
}

/** A book in the library, shown as a tab. Its id is its project id. */
export interface BookMeta {
  id: string;
  title: string;
  updatedAt: number;
}

/** What is kept for each book that is not open. The open book lives in the studio save. */
interface SavedBook {
  project: Project;
  doc: JSONContent;
  tab: string;
  collapsed: string[];
}

const bookKey = (id: string) => `questwright:book:${id}`;
/** Where a painting's image is kept: images are too large to live in the book's save. */
export const imageKey = (id: string) => `questwright:img:${id}`;
/** Where a reading's audio is kept, for the same reason. */
export const audioKey = (id: string) => `questwright:audio:${id}`;
const metaOf = (p: Project): BookMeta => ({ id: p.id, title: p.title, updatedAt: Date.now() });

interface Persisted {
  project: Project;
  doc: JSONContent;
  tab: string;
  collapsed: string[];
  /** Every book in the library, the open one included. */
  books: BookMeta[];
  aiEnabled: boolean;
  accessCode: string;
  /** Author achievements earned in this browser. */
  achievements: string[];
  /** Width of the character panel beside the editor, in pixels. */
  panelWidth: number;
  panelMode: PanelMode;
  /** Show a character's approved painting in place of their figure, where they have one. */
  portraits: boolean;
  /** The codex over the whole window, or in place of the side panel. */
  codexDock: 'full' | 'panel';
  /** Show the equipment slots around a character's figure. */
  showGear: boolean;
  /** The table of contents beside the editor. */
  outlineOpen: boolean;
  /** Painted illustrations: which service paints, at what quality, and whether new looks are painted on their own. */
  images: ImageSettings;
  /** What paintings have cost this calendar month, in US dollars (estimated). */
  imageSpend: { month: string; usd: number };
  /** Paintings and icons asked for: waiting, running, and the most recent finished ones. */
  paintLog: PaintJob[];
}

export interface PaintJob {
  id: string;
  /** The illustration key: an entry key, or "icon:" and one. */
  key: string;
  name: string;
  icon: boolean;
  /** Who was asked to paint it, as shown to the author. */
  painter: string;
  local: boolean;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  queuedAt: number;
  startedAt?: number;
  endedAt?: number;
  error?: string;
  cost?: number;
  auto?: boolean;
}

export interface LorePassState {
  total: number;
  done: number;
  added: number;
  chapter?: string;
  cancelled?: boolean;
  error?: string;
}

export interface ImageSettings {
  provider: Painter;
  /** The installed local model to paint with, when the painter is 'local'. */
  localModel?: string;
  quality: ImageQuality;
  /** Paint entries on their own when they gain a description or their look changes. */
  auto: boolean;
  /** Automatic painting stops for the month at this spend, in US dollars. */
  monthlyCap: number;
}

export const thisMonth = () => new Date().toISOString().slice(0, 7);

export interface StudioState extends Persisted {
  manuscript: Manuscript;
  /** Prose paragraphs waiting for AI extraction. */
  queue: string[];
  cursorPid: string | null;
  /** Timeline position chosen on the slider; null means "follow the cursor". */
  scrub: number | null;
  jumpTo: string | null;
  lastEditAt: number;
  aiStatus: AiStatus;
  aiBackend: AiBackend | null;
  /** The codex screen: null when closed, otherwise the entry key to open on ('' for none). */
  codexOpen: string | null;
  /** Which image services the server has a key for. */
  imageKeys: Record<ImageProvider, boolean>;
  /** Whether the desktop app has an ElevenLabs key, for reading codex entries aloud. */
  voiceKey: boolean;
  /** Local models ready to paint with (installed, with the runtime). */
  localReady: string[];
  /** Entry keys being painted now. */
  painting: string[];
  inFlight: string[];
  failed: Record<string, string>;
  toasts: Toast[];
  seen: Snapshot | null;
  /** Bumped when the document is replaced wholesale, so the editor reloads it. */
  docVersion: number;
  /** Panels that just unlocked, for a brief highlight. */
  flash: string[];
  /** The saved book has been loaded from this browser. */
  hydrated: boolean;
  skimming: string | null;

  setDoc(doc: JSONContent): void;
  setCursor(pid: string | null): void;
  setScrub(index: number | null): void;
  jump(pid: string): void;
  setTab(tab: string): void;
  toggleCollapsed(key: string): void;
  setTitle(title: string): void;
  claim(recordId: string): void;
  dismiss(recordId: string): void;
  claimAll(): void;
  togglePin(characterId: string): void;
  setLook(characterId: string, look: Look): void;
  toggleAppearanceLock(characterId: string): void;
  drawCharacter(characterId: string): void;
  setArtStyle(style: ArtStyle): void;
  setRenderStyle(render: RenderStyle): void;
  /** The look this book's paintings are made in. */
  setPaintStyle(style: ArtStyleKey): void;
  setPanelWidth(px: number): void;
  setPanelMode(mode: PanelMode): void;
  setPortraits(on: boolean): void;
  setCodexDock(dock: 'full' | 'panel'): void;
  setShowGear(on: boolean): void;
  setOutlineOpen(on: boolean): void;
  /** The lore pass in progress, or null. */
  lorePass: LorePassState | null;
  setLorePass(p: LorePassState | null): void;
  /** A lore pass's finds for some paragraphs; returns how many new memories they added. */
  addLore(items: { pid: string; text: string; finds: Pick<Extraction, 'lore' | 'relations'> }[]): number;
  markLoreRead(key: string, hash: string): void;
  setCard(key: string, card: GameCard | null): void;
  /** Chapter summaries being written, or null. `added` counts chapters summarised. */
  storyPass: LorePassState | null;
  setStoryPass(p: LorePassState | null): void;
  setChapterStory(key: string, story: ChapterStory | null): void;
  setSofar(sofar: Narrative['sofar'] | null): void;
  /** Entry keys whose cards are being written now (or waiting). */
  writingCards: string[];
  setWritingCards(keys: string[]): void;
  /** Learned system message formats: saving, switching or removing one reads the book again with them. */
  savePattern(p: LearnedPattern): void;
  updatePattern(id: string, patch: Partial<LearnedPattern>): void;
  deletePattern(id: string): void;
  /** Author correction: sets a currency or item count from the paragraph at `pid` onwards. */
  setValue(pid: string, characterId: string, kind: 'currency' | 'item', name: string, value: number): void;
  /** A written codex entry for a compendium entry, and how many memories it was written from. */
  setCodex(key: string, text: string, from: number): void;
  setCodexOpen(key: string | null): void;
  setImageSettings(patch: Partial<ImageSettings>): void;
  setImageKeys(keys: Record<ImageProvider, boolean>): void;
  setVoiceKey(has: boolean): void;
  /** Keeps a new reading of a codex entry; the one it replaces, and its audio, are dropped. */
  addNarration(key: string, n: Narration): void;
  setLocalReady(ids: string[]): void;
  setPainting(keys: string[]): void;
  logPaintJob(job: PaintJob): void;
  updatePaintJob(id: string, patch: Partial<PaintJob>): void;
  /** Takes a waiting painting out of the queue. */
  cancelPaintJob(id: string): void;
  clearPaintLog(): void;
  /** A new painting of an entry; the first one, or one asked for with `approve`, becomes the approved version. */
  addIllustration(key: string, ill: Illustration, approve?: boolean): void;
  approveIllustration(key: string, id: string): void;
  deleteIllustration(key: string, id: string): void;
  /** Adds an illustration to the house style references every new painting matches, or takes it off. */
  toggleStyleRef(id: string): void;
  /** The author's own notes on a compendium entry (or a character's story). */
  setLoreNote(key: string, text: string): void;
  /** Author's word on which magic system a skill belongs to (null: none), for every character who has it. */
  setSkillPath(skill: string, system: string | null): void;
  /** Author correction: the character puts these on from the paragraph at `pid` onwards. */
  wear(pid: string, characterId: string, items: { item: string; slot: string; rarity?: Rarity }[]): void;
  merge(from: string, into: string): void;
  setAiStatus(status: AiStatus, backend?: AiBackend | null): void;
  setAiEnabled(on: boolean): void;
  setAccessCode(code: string): void;
  startExtraction(pid: string): void;
  finishExtraction(pid: string, sentText: string, result: Extraction): void;
  failExtraction(pid: string, sentText: string, message: string): void;
  /** A batch read: applied together, with one toast. */
  finishExtractions(items: { pid: string; sentText: string; result: Extraction }[]): void;
  failExtractions(items: { pid: string; sentText: string }[], message: string): void;
  loadSample(): void;
  importSeries(books: { title: string; text: string }[], keep: number, skim: boolean): SeriesSummary;
  finishSkim(chapterId: string, result: Skim): void;
  failSkim(chapterId: string, message: string): void;
  startSkim(chapterId: string): void;
  /** Opens a new, empty book in its own tab. */
  newProject(): void;
  /** What re-reading the open book would cover: the paragraphs that would be read, in reading order. */
  rereadPlan(): { pid: string; chapter: number; chars: number }[];
  /** Queues every prose paragraph of the open book for AI reading again. */
  rereadBook(): void;
  /** Opens an exported book in its own tab. */
  importProject(project: Project, doc: JSONContent): void;
  switchBook(id: string): Promise<void>;
  /** Deletes a book for good; the open book is swapped for another first. */
  deleteBook(id: string): Promise<void>;
  toast(t: Omit<Toast, 'id'>): void;
  dropToast(id: number): void;
}

export interface SeriesSummary {
  books: number;
  tracked: number;
  paragraphs: number;
  characters: number;
  tabs: number;
  systemChanges: number;
  toRead: number;
  toSkim: number;
  unconfirmed: number;
  windowLabel: string;
}

let toastSeq = 0;

/**
 * Combines archived books with the editor's text, brings the change log up to
 * date, and lists what the AI still has to read: only the read window, newest
 * book first.
 */
function derive(project: Project, doc: JSONContent) {
  const manuscript = project.archive ? joinManuscripts(project.archive, docToManuscript(doc)) : docToManuscript(doc);
  const r = reconcile(project, manuscript, newId);
  const flat = flatten(manuscript);
  const start = r.project.window ? flat.find((p) => p.id === r.project.window!.startParagraphId)?.index ?? 0 : 0;
  const queue = r.needsExtraction
    .filter((p) => p.index >= start)
    .sort((a, b) => (b.bookIndex ?? 0) - (a.bookIndex ?? 0) || a.index - b.index)
    .map((p) => p.id);
  return { project: r.project, manuscript, queue, created: r.created };
}

function sampleState(): Pick<StudioState, 'project' | 'doc' | 'manuscript' | 'queue'> {
  const doc = manuscriptToDoc(SAMPLE);
  const { project, manuscript, queue } = derive(emptyProject(newId(), SAMPLE_TITLE), doc);
  return { project, doc, manuscript, queue };
}

export const useStudio = create<StudioState>()(
  persist(
    (set, get) => {
      /** Saves a new project state and turns whatever it unlocked into toasts. */
      const commit = (patch: Partial<StudioState> & { project: Project; manuscript?: Manuscript }, systemToasts: Omit<Toast, 'id'>[] = []) => {
        const s = get();
        const manuscript = patch.manuscript ?? s.manuscript;
        const latest = fold(patch.project, manuscript);
        const snap = snapshot(latest);
        const prev = s.seen ?? snapshot(fold(s.project, s.manuscript));
        const toasts = [...systemToasts, ...unlockToasts(prev, snap, patch.project, latest)];
        const earned = ACHIEVEMENTS.filter((a) => !s.achievements.includes(a.id) && a.test({ project: patch.project, manuscript, state: latest }));
        for (const a of earned) toasts.push({ kind: 'ach', head: 'Achievement', body: a.name });
        const flash = snap.panels.filter((p) => !prev.panels.includes(p));
        set({
          ...patch,
          seen: snap,
          achievements: earned.length ? [...s.achievements, ...earned.map((a) => a.id)] : s.achievements,
          flash: flash.length ? [...s.flash, ...flash] : s.flash,
          toasts: [...s.toasts, ...toasts.map((t) => ({ ...t, id: ++toastSeq }))].slice(-6),
        });
        if (flash.length) setTimeout(() => set({ flash: get().flash.filter((f) => !flash.includes(f)) }), 2600);
      };

      /** Puts the open book away in its own save and opens `book` in its place, as a tab. */
      const openBook = (book: SavedBook) => {
        const s = get();
        const away: SavedBook = { project: s.project, doc: s.doc, tab: s.tab, collapsed: s.collapsed };
        void idbSet(bookKey(s.project.id), away).catch(() =>
          get().toast({ kind: 'error', head: 'Could not save a book', body: `“${away.project.title}” could not be put away. Export it to keep a copy.` }),
        );
        const d = derive(book.project, book.doc);
        const books = s.books.map((b) => (b.id === s.project.id ? metaOf(s.project) : b));
        if (!books.some((b) => b.id === d.project.id)) books.push(metaOf(d.project));
        set({
          project: d.project, doc: book.doc, manuscript: d.manuscript, queue: d.queue, tab: book.tab, collapsed: book.collapsed, books,
          scrub: null, cursorPid: null, jumpTo: null, skimming: null, failed: {}, inFlight: [],
          seen: snapshot(fold(d.project, d.manuscript)), docVersion: s.docVersion + 1,
        });
      };
      const fresh = (project: Project, doc: JSONContent): SavedBook => ({ project, doc, tab: 'roster', collapsed: [] });

      const initial = sampleState();
      return {
        ...initial,
        books: [metaOf(initial.project)],
        tab: 'roster',
        collapsed: [],
        aiEnabled: true,
        accessCode: '',
        achievements: [],
        panelWidth: 420,
        panelMode: 'open',
        portraits: false,
        codexDock: 'full',
        showGear: true,
        outlineOpen: true,
        lorePass: null,
        storyPass: null,
        writingCards: [],
        images: { provider: 'gemini', quality: 'final', auto: false, monthlyCap: 10 },
        imageSpend: { month: thisMonth(), usd: 0 },
        imageKeys: { gemini: false, openai: false, flux: false },
        voiceKey: false,
        localReady: [],
        painting: [],
        paintLog: [],
        flash: [],
        hydrated: false,
        skimming: null,
        cursorPid: null,
        scrub: null,
        jumpTo: null,
        lastEditAt: 0,
        aiStatus: 'checking',
        aiBackend: null,
        codexOpen: null,
        inFlight: [],
        failed: {},
        toasts: [],
        seen: null,
        docVersion: 0,

        setDoc(doc) {
          const s = get();
          const before = new Set(s.project.records.map((r) => r.id));
          const d = derive(s.project, doc);
          const name = (id: string) => d.project.characters[id]?.name ?? id;
          const sys = d.project.records
            .filter((r) => r.source === 'parser' && !before.has(r.id) && r.change.kind !== 'mention')
            .filter((r) => !s.project.records.some((o) => o.source === 'parser' && o.paragraphId === r.paragraphId && JSON.stringify(o.change) === JSON.stringify(r.change)))
            .map((r) => ({ kind: 'sys' as const, head: 'System', body: `${r.change.kind === 'merge' || r.change.kind === 'lore' || r.change.kind === 'relation' ? '' : `${name(r.change.character)} · `}${describeChange(r.change, name)}` }));
          commit({ doc, project: d.project, manuscript: d.manuscript, queue: d.queue, lastEditAt: Date.now() }, sys.slice(0, 4));
        },
        setCursor(pid) {
          set({ cursorPid: pid, scrub: null });
        },
        setScrub(index) {
          set({ scrub: index });
        },
        jump(pid) {
          set({ jumpTo: pid });
        },
        setTab(tab) {
          set({ tab });
        },
        toggleCollapsed(key) {
          const c = get().collapsed;
          set({ collapsed: c.includes(key) ? c.filter((k) => k !== key) : [...c, key] });
        },
        setTitle(title) {
          const s = get();
          set({ project: { ...s.project, title }, books: s.books.map((b) => (b.id === s.project.id ? { ...b, title } : b)) });
        },
        claim(recordId) {
          const project = structuredClone(get().project);
          const r = project.records.find((x) => x.id === recordId);
          if (!r) return;
          r.status = 'applied';
          if (r.change.kind === 'merge') applyMerge(project.characters, r.change.from, r.change.into);
          commit({ project });
        },
        dismiss(recordId) {
          const project = structuredClone(get().project);
          const r = project.records.find((x) => x.id === recordId);
          if (r) r.status = 'dismissed';
          commit({ project });
        },
        claimAll() {
          const project = structuredClone(get().project);
          for (const r of project.records) {
            if (r.status !== 'proposed') continue;
            r.status = 'applied';
            if (r.change.kind === 'merge') applyMerge(project.characters, r.change.from, r.change.into);
          }
          commit({ project });
        },
        togglePin(characterId) {
          const project = structuredClone(get().project);
          const c = project.characters[characterId];
          if (!c) return;
          c.pinned = !c.pinned;
          commit({ project });
        },
        setLook(characterId, look) {
          const project = structuredClone(get().project);
          const c = project.characters[characterId];
          if (!c) return;
          c.look = look;
          set({ project });
        },
        toggleAppearanceLock(characterId) {
          const project = structuredClone(get().project);
          const c = project.characters[characterId];
          if (!c) return;
          c.lockedAppearance = !c.lockedAppearance;
          commit({ project });
        },
        drawCharacter(characterId) {
          const project = structuredClone(get().project);
          const c = project.characters[characterId];
          if (!c) return;
          c.drawn = true;
          set({ project });
        },
        setPanelWidth(panelWidth) {
          set({ panelWidth: Math.round(panelWidth) });
        },
        savePattern(p) {
          const s = get();
          const patterns = [...(s.project.patterns ?? []).filter((x) => x.id !== p.id), p];
          const d = derive({ ...s.project, patterns }, s.doc);
          commit({ project: d.project, manuscript: d.manuscript, queue: d.queue });
        },
        updatePattern(id, patch) {
          const s = get();
          const patterns = (s.project.patterns ?? []).map((x) => (x.id === id ? { ...x, ...patch } : x));
          const d = derive({ ...s.project, patterns }, s.doc);
          commit({ project: d.project, manuscript: d.manuscript, queue: d.queue });
        },
        deletePattern(id) {
          const s = get();
          const d = derive({ ...s.project, patterns: (s.project.patterns ?? []).filter((x) => x.id !== id) }, s.doc);
          commit({ project: d.project, manuscript: d.manuscript, queue: d.queue });
        },
        setLorePass(lorePass) {
          set({ lorePass });
        },
        addLore(items) {
          let project = get().project;
          let added = 0;
          for (const it of items) {
            const r = applyLore(project, it.pid, it.text, it.finds, newId);
            project = r.project;
            added += r.added;
          }
          if (added) commit({ project });
          return added;
        },
        setWritingCards(writingCards) {
          set({ writingCards });
        },
        setCard(key, card) {
          const p = get().project;
          const cards = { ...p.cards };
          if (card) cards[key] = card;
          else delete cards[key];
          set({ project: { ...p, cards } });
        },
        setStoryPass(storyPass) {
          set({ storyPass });
        },
        setChapterStory(key, story) {
          const p = get().project;
          const chapters = { ...p.narrative?.chapters };
          if (story) chapters[key] = story;
          else delete chapters[key];
          set({ project: { ...p, narrative: { ...p.narrative, chapters } } });
        },
        setSofar(sofar) {
          const p = get().project;
          const narrative: Narrative = { chapters: p.narrative?.chapters ?? {} };
          if (sofar) narrative.sofar = sofar;
          set({ project: { ...p, narrative } });
        },
        markLoreRead(key, hash) {
          const p = get().project;
          set({ project: { ...p, loreRead: { ...p.loreRead, [key]: hash } } });
        },
        setOutlineOpen(outlineOpen) {
          set({ outlineOpen });
        },
        setShowGear(showGear) {
          set({ showGear });
        },
        setCodexDock(codexDock) {
          set({ codexDock });
        },
        setPortraits(portraits) {
          set({ portraits });
        },
        setPanelMode(panelMode) {
          set({ panelMode });
        },
        setRenderStyle(render) {
          const s = get();
          set({ project: { ...s.project, art: { style: s.project.art?.style ?? 'painterly', render } } });
        },
        setPaintStyle(paint) {
          const p = get().project;
          set({ project: { ...p, art: { style: p.art?.style ?? 'painterly', ...p.art, paint } } });
        },
        setArtStyle(style) {
          const p = get().project;
          set({ project: { ...p, art: { ...p.art, style } } });
        },
        setValue(pid, characterId, kind, name, value) {
          const project = structuredClone(get().project);
          const change =
            kind === 'currency'
              ? ({ kind: 'currency', character: characterId, currency: name, delta: 0, set: value } as const)
              : ({ kind: 'item', character: characterId, item: name, delta: 0, set: value } as const);
          project.records.push({ id: newId(), paragraphId: pid, textHash: '', source: 'author', status: 'applied', change });
          commit({ project });
        },
        setCodexOpen(codexOpen) {
          set({ codexOpen });
        },
        setImageSettings(patch) {
          set({ images: { ...get().images, ...patch } });
        },
        setImageKeys(imageKeys) {
          set({ imageKeys });
        },
        setVoiceKey(voiceKey) {
          set({ voiceKey });
        },
        addNarration(key, n) {
          const project = structuredClone(get().project);
          const old = project.narrations?.[key];
          project.narrations = { ...project.narrations, [key]: n };
          set({ project });
          if (old && old.id !== n.id) void idbDelete(audioKey(old.id)).catch(() => undefined);
        },
        setLocalReady(localReady) {
          set({ localReady });
        },
        logPaintJob(job) {
          set({ paintLog: [...get().paintLog, job].slice(-80) });
        },
        updatePaintJob(id, patch) {
          set({ paintLog: get().paintLog.map((j) => (j.id === id ? { ...j, ...patch } : j)) });
        },
        cancelPaintJob(id) {
          const s = get();
          const job = s.paintLog.find((j) => j.id === id);
          if (job?.status !== 'queued') return;
          set({ paintLog: s.paintLog.map((j) => (j.id === id ? { ...j, status: 'cancelled', endedAt: Date.now() } : j)), painting: s.painting.filter((k) => k !== job.key) });
        },
        clearPaintLog() {
          set({ paintLog: get().paintLog.filter((j) => j.status === 'queued' || j.status === 'running') });
        },
        setPainting(painting) {
          set({ painting });
        },
        addIllustration(key, ill, approve) {
          const s = get();
          const project = structuredClone(s.project);
          const prev = project.illustrations?.[key];
          const next = { versions: [...(prev?.versions ?? []), ill], approved: approve || !prev?.approved ? ill.id : prev.approved };
          project.illustrations = { ...project.illustrations, [key]: next };
          const month = thisMonth();
          const usd = (s.imageSpend.month === month ? s.imageSpend.usd : 0) + ill.cost;
          set({ project, imageSpend: { month, usd } });
        },
        approveIllustration(key, id) {
          const project = structuredClone(get().project);
          const set_ = project.illustrations?.[key];
          if (!set_?.versions.some((v) => v.id === id)) return;
          set_.approved = id;
          set({ project });
        },
        deleteIllustration(key, id) {
          const project = structuredClone(get().project);
          const set_ = project.illustrations?.[key];
          if (!set_) return;
          set_.versions = set_.versions.filter((v) => v.id !== id);
          if (set_.approved === id) set_.approved = set_.versions.at(-1)?.id;
          if (!set_.versions.length) delete project.illustrations![key];
          project.styleRefs = project.styleRefs?.filter((r) => r !== id);
          set({ project });
          void idbDelete(imageKey(id)).catch(() => undefined);
        },
        toggleStyleRef(id) {
          const project = structuredClone(get().project);
          const refs = project.styleRefs ?? [];
          project.styleRefs = refs.includes(id) ? refs.filter((r) => r !== id) : [...refs, id].slice(-3);
          set({ project });
        },
        setCodex(key, text, from) {
          const project = structuredClone(get().project);
          project.codex = { ...project.codex, [key]: { text, from } };
          set({ project });
        },
        setLoreNote(key, text) {
          const project = structuredClone(get().project);
          const notes = { ...project.loreNotes };
          if (text.trim()) notes[key] = text;
          else delete notes[key];
          project.loreNotes = notes;
          set({ project });
        },
        setSkillPath(skill, system) {
          const project = structuredClone(get().project);
          project.skillPaths = { ...project.skillPaths, [skill]: { ...project.skillPaths?.[skill], system } };
          commit({ project });
        },
        wear(pid, characterId, items) {
          const project = structuredClone(get().project);
          for (const { item, slot, rarity } of items) {
            project.records.push({ id: newId(), paragraphId: pid, textHash: '', source: 'author', status: 'applied', change: { kind: 'equip', character: characterId, item, slot, rarity } });
          }
          commit({ project });
        },
        merge(from, into) {
          const project = structuredClone(get().project);
          applyMerge(project.characters, from, into);
          const tab = get().tab === from ? into : get().tab;
          commit({ project, tab });
        },
        setAiStatus(aiStatus, aiBackend) {
          set(aiBackend === undefined ? { aiStatus } : { aiStatus, aiBackend });
        },
        setAiEnabled(aiEnabled) {
          set({ aiEnabled });
        },
        setAccessCode(accessCode) {
          set({ accessCode, aiStatus: 'checking' });
        },
        startExtraction(pid) {
          set({ inFlight: [...get().inFlight, pid] });
        },
        finishExtraction(pid, sentText, result) {
          get().finishExtractions([{ pid, sentText, result }]);
        },
        finishExtractions(items) {
          const s = get();
          const done = new Set(items.map((x) => x.pid));
          const inFlight = s.inFlight.filter((x) => !done.has(x));
          const texts = new Map(s.manuscript.chapters.flatMap((c) => c.paragraphs).map((p) => [p.id, p.text]));
          let project = s.project;
          let proposals = 0;
          const applied = new Set<string>();
          for (const { pid, sentText, result } of items) {
            // Paragraphs edited while they were being read stay queued for another pass.
            if (texts.get(pid) !== sentText) continue;
            const r = applyExtraction(project, pid, sentText, result, newId);
            project = r.project;
            proposals += r.proposals;
            applied.add(pid);
          }
          if (!applied.size) return set({ inFlight });
          const queue = s.queue.filter((x) => !applied.has(x));
          const toasts = proposals ? [{ kind: 'unlock' as const, head: 'Loot found', body: `${proposals} new ${proposals === 1 ? 'find' : 'finds'} to claim` }] : [];
          commit({ project, queue, inFlight }, toasts);
        },
        failExtraction(pid, sentText, message) {
          get().failExtractions([{ pid, sentText }], message);
        },
        failExtractions(items, message) {
          const s = get();
          const failed = { ...s.failed, ...Object.fromEntries(items.map((x) => [x.pid, x.sentText])) };
          const gone = new Set(items.map((x) => x.pid));
          set({ inFlight: s.inFlight.filter((x) => !gone.has(x)), failed });
          get().toast({ kind: 'error', head: items.length > 1 ? `Could not read ${items.length} paragraphs` : 'Could not read a paragraph', body: message });
        },
        importSeries(books, keep, skim) {
          const batch = newId();
          const all = books.map((b, i) => splitBook(b.text, b.title, `${batch}-${i}-`));
          const cut = Math.max(0, books.length - keep);
          const archive = { chapters: all.slice(0, cut).flat() };
          const window = { chapters: all.slice(cut).flat() };
          const first = window.chapters[0]?.paragraphs[0]?.id;
          const base = emptyProject(newId(), books.length > 1 ? `${books[0]!.title} – ${books[books.length - 1]!.title}` : books[0]?.title ?? 'Imported book');
          if (cut > 0) {
            base.archive = archive;
            if (first) base.window = { startParagraphId: first };
            if (skim) base.skimPending = archive.chapters.filter((c) => c.paragraphs.length).map((c) => c.id);
          }
          openBook(fresh(base, manuscriptToDoc(window)));
          const d = get();
          const latest = fold(d.project, d.manuscript);
          const flat = flatten(d.manuscript);
          const startAt = first ? flat.find((p) => p.id === first) : undefined;
          return {
            books: books.length,
            tracked: books.length - cut,
            paragraphs: flat.length,
            characters: Object.keys(latest.sheets).length,
            tabs: Object.values(latest.sheets).filter((s) => s.promoted).length,
            systemChanges: d.project.records.filter((r) => r.source === 'parser').length,
            toRead: d.queue.length,
            toSkim: d.project.skimPending?.length ?? 0,
            unconfirmed: Object.values(latest.sheets).reduce((n, s) => n + s.unconfirmed.length, 0),
            windowLabel: startAt ? label(startAt) : '',
          };
        },
        startSkim(chapterId) {
          set({ skimming: chapterId });
        },
        finishSkim(chapterId, result) {
          const s = get();
          const chapter = s.project.archive?.chapters.find((c) => c.id === chapterId);
          const pending = (s.project.skimPending ?? []).filter((id) => id !== chapterId);
          if (!chapter?.paragraphs.length) return set({ skimming: null, project: { ...s.project, skimPending: pending } });
          const r = applySkim(s.project, chapter, result, newId);
          commit({ project: { ...r.project, skimPending: pending }, skimming: null });
        },
        failSkim(chapterId, message) {
          const s = get();
          set({ skimming: null, project: { ...s.project, skimPending: (s.project.skimPending ?? []).filter((id) => id !== chapterId) } });
          get().toast({ kind: 'error', head: 'Could not skim a chapter', body: message });
        },
        loadSample() {
          const { project, doc } = sampleState();
          openBook(fresh(project, doc));
        },
        rereadPlan() {
          const s = get();
          const d = derive({ ...s.project, extracted: {} }, s.doc);
          const byId = new Map(flatten(d.manuscript).map((p) => [p.id, p]));
          return d.queue.map((pid) => ({ pid, chapter: byId.get(pid)?.chapterIndex ?? 0, chars: byId.get(pid)?.text.length ?? 0 }));
        },
        rereadBook() {
          const s = get();
          // Forget which paragraphs were read; claimed and dismissed finds stay, so nothing is proposed twice.
          const d = derive({ ...s.project, extracted: {} }, s.doc);
          set({ project: d.project, manuscript: d.manuscript, queue: d.queue, failed: {} });
          get().toast({ kind: 'unlock', head: 'Re-reading the book', body: `${d.queue.length} paragraphs queued. Pause any time from the header.` });
        },
        newProject() {
          openBook(fresh(emptyProject(newId(), 'Untitled book'), BLANK_DOC));
        },
        importProject(project, doc) {
          // Opening the same export twice makes a second copy rather than overwriting the first.
          const id = get().books.some((b) => b.id === project.id) ? newId() : project.id;
          openBook(fresh({ ...project, id }, doc));
        },
        async switchBook(id) {
          if (id === get().project.id) return;
          const saved = await idbGet<SavedBook>(bookKey(id)).catch(() => undefined);
          if (!saved?.project || !saved.doc) {
            get().toast({ kind: 'error', head: 'Could not open that book', body: 'Its save was not found in this app.' });
            return;
          }
          openBook(saved);
        },
        async deleteBook(id) {
          if (id === get().project.id) {
            const other = get().books.find((b) => b.id !== id);
            if (other) await get().switchBook(other.id);
            else get().newProject();
            if (get().project.id === id) return;
          }
          set({ books: get().books.filter((b) => b.id !== id) });
          const saved = await idbGet<SavedBook>(bookKey(id)).catch(() => undefined);
          for (const ill of Object.values(saved?.project.illustrations ?? {}).flatMap((x) => x.versions)) void idbDelete(imageKey(ill.id)).catch(() => undefined);
          for (const n of Object.values(saved?.project.narrations ?? {})) void idbDelete(audioKey(n.id)).catch(() => undefined);
          await idbDelete(bookKey(id)).catch(() => undefined);
        },
        toast(t) {
          set({ toasts: [...get().toasts, { ...t, id: ++toastSeq }].slice(-6) });
        },
        dropToast(id) {
          set({ toasts: get().toasts.filter((t) => t.id !== id) });
        },
      };
    },
    {
      name: 'questwright:studio',
      version: 1,
      storage: idbPersist<Persisted>(),
      onRehydrateStorage: () => () => {
        useStudio.setState((s) => ({ hydrated: true, docVersion: s.docVersion + 1 }));
      },
      partialize: (s): Persisted => ({ project: s.project, doc: s.doc, tab: s.tab, collapsed: s.collapsed, books: s.books, aiEnabled: s.aiEnabled, accessCode: s.accessCode, achievements: s.achievements, panelWidth: s.panelWidth, panelMode: s.panelMode, portraits: s.portraits, codexDock: s.codexDock, showGear: s.showGear, outlineOpen: s.outlineOpen, images: s.images, imageSpend: s.imageSpend, paintLog: s.paintLog.filter((j) => j.status !== 'queued' && j.status !== 'running') }),
      merge: (persisted, current) => {
        const p = persisted as Partial<Persisted> | undefined;
        if (!p?.project || !p.doc) return current;
        const d = derive(p.project, p.doc);
        // Saves from before the library hold one book: it becomes the first tab.
        const books = (p.books ?? []).map((b) => (b.id === d.project.id ? { ...b, title: d.project.title } : b));
        if (!books.some((b) => b.id === d.project.id)) books.unshift(metaOf(d.project));
        return { ...current, ...p, images: { ...current.images, ...p.images }, books, project: d.project, manuscript: d.manuscript, queue: d.queue };
      },
    },
  ),
);
