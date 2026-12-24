import type { ArtStyleKey, IllustrationSet } from './art';
import type { Narration } from './narration';
import type { LearnedPattern } from './patterns';
import type { GameCard } from './cards';
import type { Narrative } from './narrative';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export interface Paragraph {
  id: string;
  text: string;
}

export interface Chapter {
  id: string;
  title: string;
  /** Title of the book this chapter belongs to, for multi-book series. */
  book?: string;
  paragraphs: Paragraph[];
}

export interface Manuscript {
  chapters: Chapter[];
}

export interface Character {
  id: string;
  name: string;
  aliases: string[];
  role?: string;
  description?: string;
  /** Author pinned this character to a tab before any game-mechanic event. */
  pinned?: boolean;
  /** Set when the author confirmed this character is the same person as another. */
  mergedInto?: string;
  /** Appearance changes from the story no longer alter this character's figure. */
  lockedAppearance?: boolean;
  /** Look traits the author chose for the character figure. */
  look?: Look;
  /** Look traits the story describes, read by the AI; used where the author has not chosen. */
  lookHints?: Partial<Pick<Look, 'outfit' | 'hair' | 'hairColor' | 'cloth' | 'model'>>;
  /** The author asked for a figure before the character earned a tab. */
  drawn?: boolean;
}

export type Outfit = 'tunic' | 'robe' | 'coat' | 'cloak' | 'armor';
export type HairStyle = 'short' | 'long' | 'spiky' | 'bald' | 'hood';

export interface Look {
  outfit: Outfit;
  hair: HairStyle;
  skin: string;
  hairColor: string;
  cloth: string;
  accent: string;
  /** Height relative to an average adult, 0.85 to 1.15. */
  build: number;
  /** Which 3D base model to use: a built-in id, or "custom" for one the author uploaded. */
  model?: string;
}

export type Registry = Record<string, Character>;

/**
 * One thing the story did to a character. Character fields hold character ids
 * once resolved; parser and AI output carry names until `resolveDrafts` maps them.
 */
export type Change =
  | { kind: 'mention'; character: string }
  | { kind: 'stat'; character: string; stat: string; set?: number; delta?: number }
  | { kind: 'class'; character: string; name: string }
  | { kind: 'title'; character: string; name: string }
  | { kind: 'currency'; character: string; currency: string; delta: number; set?: number }
  | { kind: 'skill'; character: string; skill: string; level: number; replaces?: string; system?: string; requires?: string }
  /** The character takes up a magic system, discipline or path. */
  | { kind: 'magic'; character: string; system: string }
  /** A fact for the compendium: who someone is, where they come from, what a creature or place is. `character` is set when the subject is a character. */
  | { kind: 'lore'; character?: string; subject: string; category: LoreCategory; fact: string; lore?: LoreKind; speaker?: string }
  /** A lasting link between two entities: "Lyra" "is the sister of" "Kael". Ids are set where an end is a character. */
  | { kind: 'relation'; subject: string; object: string; relation: string; subjectId?: string; objectId?: string }
  | { kind: 'item'; character: string; item: string; delta: number; set?: number; rarity?: Rarity }
  | { kind: 'equip'; character: string; slot: string; item: string; rarity?: Rarity }
  | { kind: 'unequip'; character: string; slot: string }
  | { kind: 'blessing'; character: string; blessing: string; points: number }
  | { kind: 'appearance'; character: string; note: string }
  | { kind: 'merge'; from: string; into: string };

export type ChangeKind = Change['kind'];

export const LORE_CATEGORIES = ['character', 'creature', 'place', 'faction', 'item', 'spell', 'magic', 'other'] as const;
/** A fact (backstory, what something is), a trait (a short descriptor), or something said (a quote, with its speaker). */
export const LORE_KINDS = ['fact', 'trait', 'said'] as const;
export type LoreKind = (typeof LORE_KINDS)[number];
export type LoreCategory = (typeof LORE_CATEGORIES)[number];

/** Where a change came from. Parser changes apply on their own; AI changes wait for the author. */
export type Source = 'parser' | 'ai' | 'author';
export type Status = 'applied' | 'proposed' | 'dismissed';

export interface ChangeRecord {
  id: string;
  paragraphId: string;
  /** Hash of the paragraph text the change was read from. */
  textHash: string;
  source: Source;
  status: Status;
  change: Change;
  /** The words in the paragraph that support the change. */
  quote?: string;
}

export interface Project {
  id: string;
  title: string;
  /** Character that bracketed system messages refer to when they name no one. */
  protagonistId?: string;
  characters: Registry;
  records: ChangeRecord[];
  /** Text hash of each paragraph the last time the system-box parser read it. */
  parsed: Record<string, string>;
  /** Text hash of each paragraph the last time AI extraction ran on it. */
  extracted: Record<string, string>;
  /**
   * Set by a limited series import: prose before this paragraph was never read,
   * so balances carried into it are shown as unconfirmed until the author sets them.
   */
  window?: { startParagraphId: string };
  /** Earlier books of a series, kept read-only outside the editor. Their system boxes are still tracked. */
  archive?: Manuscript;
  /** Chapters of archived books still waiting for a character skim. */
  skimPending?: string[];
  /** How characters are drawn (palette and figure renderer), and the look paintings are made in. */
  art?: { style: ArtStyle; render?: RenderStyle; paint?: ArtStyleKey };
  /** Author's word on which magic system a skill belongs to, and what it builds on. Wins over the AI's reading. */
  skillPaths?: Record<string, { system: string | null; requires?: string }>;
  /** The author's own notes on compendium entries, by entry key. */
  loreNotes?: Record<string, string>;
  /** Codex entries written from memory (by the AI or the author), by entry key, with how many memories they were written from. */
  codex?: Record<string, { text: string; from: number }>;
  /** Painted illustrations, by entry key: every version, and the one the author approved. */
  illustrations?: Record<string, IllustrationSet>;
  /** Codex entries read aloud, by entry key: the current reading (its audio is kept outside the project). */
  narrations?: Record<string, Narration>;
  /** Images (illustration ids) every new painting should match in style. */
  styleRefs?: string[];
  /** System message formats the author taught the parser. */
  patterns?: LearnedPattern[];
  /** Chapters the lore pass has read: first paragraph id → hash of the chapter's text when it was read. */
  loreRead?: Record<string, string>;
  /** Tabletop cards for skills, spells, magic systems and items, by entry key. */
  cards?: Record<string, GameCard>;
  /** The story so far: chapter summaries, plot threads and a synopsis. */
  narrative?: Narrative;
}

export type ArtStyle = 'painterly' | 'ink' | 'ember';
/** How characters are drawn: animated anime-style 3D, or still pen-and-ink illustrations like a printed book. */
export type RenderStyle = 'anime' | 'storybook';


export type PanelKey = 'stats' | 'equipment' | 'inventory' | 'skills' | 'currencies' | 'blessings' | 'titles';

export interface Sheet {
  characterId: string;
  firstSeen?: number;
  lastSeen?: number;
  promoted: boolean;
  panels: PanelKey[];
  className?: string;
  stats: Record<string, number>;
  currencies: Record<string, number>;
  skills: { name: string; level: number; evolvedFrom?: string; system?: string; requires?: string; /** Paragraph where it was first gained. */ at?: string }[];
  /** Magic systems the character has taken up, in the order they did. Each gets its own panel. */
  magic: { system: string; at: string }[];
  /** What the story has revealed about the character, in order: their backstory as it unfolds. */
  lore: { fact: string; at: string; recordId: string }[];
  items: Record<string, { count: number; rarity?: Rarity }>;
  /** What is worn or held, by slot, with the paragraph where it was put on. */
  equipment: Record<string, { item: string; rarity?: Rarity; at?: string }>;
  titles: string[];
  blessings: string[];
  blessingPoints: number;
  appearance: { version: number; notes: string[] };
  /** "currency:Gold" or "item:Wolf Pelt" values carried into a limited import that the author has not confirmed. */
  unconfirmed: string[];
}

export interface WorldDefs {
  currencies: string[];
  stats: string[];
  slots: string[];
  skills: string[];
  blessings: string[];
  /** Magic systems discovered so far, each a tree of the skills the story has shown in it. */
  magic: MagicSystem[];
}

export interface MagicSystem {
  name: string;
  skills: { name: string; requires?: string; /** Paragraph where the world first saw it. */ at: string; /** Characters who have it. */ holders: string[] }[];
}

export type WarningKind = 'negative-currency' | 'negative-item' | 'unknown-skill' | 'level-down';

export interface ContinuityWarning {
  kind: WarningKind;
  paragraphId: string;
  characterId: string;
  message: string;
}

export interface WorldState {
  /** Index of the last paragraph included, in manuscript order. -1 for an empty book. */
  position: number;
  sheets: Record<string, Sheet>;
  world: WorldDefs;
  warnings: ContinuityWarning[];
  /** Every character, creature, place, faction and item discovered so far, in order of first appearance. */
  compendium: CompendiumEntry[];
}

export interface CompendiumEntry {
  /** "char:<id>" for characters, "lore:<lowercase name>" for everything else. */
  key: string;
  name: string;
  category: LoreCategory;
  characterId?: string;
  /** Paragraph where it first appears. */
  firstAt: string;
  facts: { fact: string; at: string; recordId: string }[];
  /** Short descriptors: looks, manner, temperament. */
  traits: { text: string; at: string; recordId: string }[];
  /** Things said about or by this entity. */
  said: { text: string; speaker?: string; at: string; recordId: string }[];
  /** Links to other entries, in both directions. */
  relations: { key: string; name: string; relation: string; direction: 'out' | 'in'; at: string; recordId: string }[];
  aliases: string[];
}
