import { isMarks, parseState, type BingoState } from "./card";

/**
 * Cards saved in this browser. Each card has its own key, so two tabs editing
 * different cards never overwrite each other. Marks made on someone else's
 * shared card live apart from the visitor's own cards.
 */
const CARD = "bingo-card:";
const CURRENT = "bingo-current";
const SHARED = "bingo-shared-marks";
const SHARED_KEPT = 30;

export interface SavedCard {
  id: string;
  /** When it last changed, or 0 if that was never recorded. */
  updated: number;
  state: BingoState;
}

export class BingoStorage {
  constructor(private readonly storage: Storage | null) {}

  list(): SavedCard[] {
    const cards: SavedCard[] = [];
    try {
      for (let index = 0; index < (this.storage?.length ?? 0); index += 1) {
        const key = this.storage!.key(index);
        if (!key?.startsWith(CARD)) continue;
        const card = this.load(key.slice(CARD.length));
        if (card) cards.push(card);
      }
    } catch {
      return cards;
    }
    return cards.sort((a, b) => b.updated - a.updated || a.id.localeCompare(b.id));
  }

  load(id: string): SavedCard | null {
    const value = this.read(CARD + id) as { updated?: unknown } | null;
    const state = parseState(value);
    return state && { id, state, updated: typeof value?.updated === "number" ? value.updated : 0 };
  }

  /** The card last worked on, or the newest one. */
  current(): SavedCard | null {
    const id = this.read(CURRENT);
    return (typeof id === "string" ? this.load(id) : null) ?? this.list()[0] ?? null;
  }

  save(id: string, state: BingoState, updated = Date.now()): boolean {
    return this.write(CARD + id, { ...state, updated }) && this.write(CURRENT, id);
  }

  use(id: string): void {
    this.write(CURRENT, id);
  }

  /** Storage that throws never saved anything, so there is nothing to remove. */
  remove(id: string): void {
    try {
      this.storage?.removeItem(CARD + id);
    } catch {
      return;
    }
  }

  /** Whether a card is gone. Storage that can't be read says nothing either way. */
  missing(id: string): boolean {
    try {
      return this.storage?.getItem(CARD + id) === null;
    } catch {
      return false;
    }
  }

  /** Whether the stored copy of a card matches the given one. */
  holds(id: string, state: BingoState): boolean {
    const saved = this.load(id);
    return saved !== null && JSON.stringify(saved.state) === JSON.stringify(parseState(state));
  }

  isSharedKey(key: string | null): boolean {
    return key === SHARED;
  }

  /** Whether a storage key holds this card, or any card when no id is given. */
  isCardKey(key: string | null, id?: string): boolean {
    return id === undefined ? key === null || key.startsWith(CARD) : key === CARD + id;
  }

  sharedMarks(hash: string): boolean[] | null {
    const entry = this.shared().find(([key]) => key === fingerprint(hash));
    return entry ? entry[1] : null;
  }

  saveSharedMarks(hash: string, marks: boolean[]): boolean {
    const key = fingerprint(hash);
    const others = this.shared().filter(([other]) => other !== key);
    return this.write(SHARED, [[key, marks], ...others].slice(0, SHARED_KEPT));
  }

  private shared(): [string, boolean[]][] {
    const value = this.read(SHARED);
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is [string, boolean[]] =>
      Array.isArray(entry) && typeof entry[0] === "string" && isMarks(entry[1]));
  }

  private read(key: string): unknown {
    try {
      return JSON.parse(this.storage?.getItem(key) ?? "null");
    } catch {
      return null;
    }
  }

  private write(key: string, value: unknown): boolean {
    try {
      if (!this.storage) return false;
      this.storage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }
}

/** A short name for a shared card (cyrb53), so its text is not stored just to remember marks. */
function fingerprint(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
