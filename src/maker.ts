/** The page's behavior: drawing the card, typing on it, moving squares and ideas, and keeping cards safe. */
import { addIdeas, drop, fillEmpty, IDEAS_LIMIT, isMovable, setFree, shuffle, type Piece, type Target } from "./board";
import {
  BingoError, blankState, CENTER, clampText, decodeShare, encodeShare, fieldText, fitText, freshState, hasOwnMarks,
  imageName, isBlank, isShareHash, parseList, SIZE, SQUARE_LIMIT, SQUARES, squareText, startingMarks, TITLE_LIMIT,
  visibleSquares, type BingoState,
} from "./card";
import { cardInks, COLOR_SETS, colorWarning, parseHex, sameColors, type CardColors, type ColorPart } from "./colors";
import { enableDragging } from "./drag";
import { focusText, makePlainText, setEditable, showText } from "./editable";
import { fontPicker } from "./font-picker";
import { fontList, loadFont, type CardFont } from "./fonts";
import { IMAGE_SIZES } from "./image-layout";
import { prefillTool } from "./prefill";
import { savedCards } from "./saved-cards";
import { BingoStorage } from "./storage";
import { registerTool } from "./webmcp";

type Mode = "edit" | "play";

const GONE = "This card was deleted in another tab.";
const NOT_SAVING = "This browser isn't saving your card. Copy a share link before you leave.";

/** The last change to the card, and how to take it back. */
interface Change {
  message: string;
  /** Returns what to say, "Undone." if nothing, or an empty string to say nothing. */
  takeBack(): string | void;
  /** Deleting a card can still be taken back after opening another one. */
  deletion: boolean;
  /** The message stays until it is dismissed or something else changes. */
  pinned: boolean;
}

/** How long messages stay, with and without an Undo. */
const UNDO_TIME = 6000;
const PLAIN_TIME = 8000;

const OWN_FONT = "Source Serif and Newsreader";

const PARTS: readonly { part: ColorPart; name: string }[] = [
  { part: "background", name: "Background" },
  { part: "text", name: "Text and lines" },
  { part: "marked", name: "Marked squares" },
];

/** Where this build is hosted, for example https://example.com/bingo/ */
const home = new URL(import.meta.env.BASE_URL, location.origin).href;

function localStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function element(tag: string, className: string, text = ""): HTMLElement {
  const made = document.createElement(tag);
  made.className = className;
  made.textContent = text;
  return made;
}

function button(className: string, text = ""): HTMLButtonElement {
  const made = element("button", className, text) as HTMLButtonElement;
  made.type = "button";
  return made;
}

/** Card text only ever reaches the page through textContent and value, never as markup. */
export function mountBingo(): void {
  const root = document.getElementById("bingo");
  if (!root) return;
  const get = <T extends HTMLElement>(id: string) => document.getElementById(`bingo-${id}`) as T;

  const cardSection = get("card");
  const cardTitle = get("card-title");
  const grid = get("grid");
  const tray = get("tray");
  const ideaList = get("ideas");
  const addInput = get<HTMLInputElement>("add");
  const addError = get("add-error");
  const imageSize = get<HTMLSelectElement>("image-size");
  const includeMarks = get<HTMLInputElement>("include-marks");
  const linkField = get("link-field");
  const link = get<HTMLInputElement>("link");
  const alertText = get("alert");
  const hint = get("hint");
  const status = get("status");
  const statusText = get("status-text");
  const fontStatus = get("font-status");
  const dialog = get<HTMLDialogElement>("dialog");
  const modeButtons = [...root.querySelectorAll<HTMLButtonElement>("[data-set-mode]")];
  const undoButton = get<HTMLButtonElement>("undo");
  const dismiss = get<HTMLButtonElement>("dismiss");

  const letters = [..."BINGO"].map((letter) => {
    const made = element("span", "bingo-letter", letter);
    made.setAttribute("aria-hidden", "true");
    return made;
  });
  const squares = Array.from({ length: SQUARES }, (_, index) => {
    const square = element("div", "bingo-square");
    square.dataset.square = String(index);
    const place = element("span", "sr-only");
    const text = element("span", "bingo-text");
    text.dir = "auto";
    text.enterKeyHint = "next";
    square.append(place, text);
    return { square, place, text };
  });
  grid.append(...letters, ...squares.map(({ square }) => square));
  imageSize.append(...IMAGE_SIZES.map(({ id: value, name }) => new Option(name, value)));

  const storage = new BingoStorage(localStore());
  let id = newId();
  let state = blankState();
  /** The fragment of the shared card on screen, or null for the visitor's own card. */
  let shared: string | null = null;
  let mode: Mode = "edit";
  /** The square the keyboard is on. */
  let active = 0;
  /** The square being typed in. */
  let editing: number | null = null;
  /** What was picked up without dragging, and is waiting to be put down. */
  let carrying: Piece | null = null;
  /** The idea the Tab key reaches. */
  let activeIdea = 0;
  /** The card before a run of color changes, so one Undo takes back the whole run. */
  let beforeColor: BingoState | null = null;
  /** The font the card is asking for, or null to ask again. */
  let wantedFont: string | null = "";
  /** The Google font on screen, or null for the site's own. */
  let shownFont: CardFont | null = null;
  /** Settles when the wanted font is on screen or has failed. */
  let fontReady: Promise<void> = Promise.resolve();
  /** Null once anything newer has happened, so an old undo never overwrites newer work. */
  let last: Change | null = null;
  let statusTimer = 0;
  let statusTime = 0;
  /** Whether a mouse or pen is over the message. A finger leaves nothing behind. */
  let hovering = false;
  /** Where the focus was before it went into the message. */
  let focusedBefore: HTMLElement | null = null;
  /** What the text being typed over said at the start. */
  let squareBefore: string | null = null;
  let titleBefore: string | null = null;
  /** Ideas were just added, and nothing has been typed in the box since. */
  let justAdded = false;
  /** The last change on screen could not be stored. */
  let unsaved = false;
  /** This browser has held the card on screen. */
  let stored = false;
  /** Another tab deleted the card on screen. Only the person here can bring it back. */
  let gone = false;


  /** Shows a message, or puts the current one away. A pinned one comes back after a shorter one. */
  function say(message: string): void {
    if (message) showMessage(message, false, PLAIN_TIME);
    else if (last?.pinned) showMessage(last.message, true, 0);
    else closeMessage();
  }

  function showMessage(message: string, withUndo: boolean, time: number): void {
    if (statusText.textContent !== message) statusText.textContent = message;
    undoButton.hidden = !withUndo;
    dismiss.hidden = false;
    status.toggleAttribute("data-open", true);
    statusTime = time;
    placeMessage();
    startTimer();
  }

  function closeMessage(): void {
    clearTimeout(statusTimer);
    const focused = status.contains(document.activeElement);
    statusText.textContent = "";
    undoButton.hidden = true;
    dismiss.hidden = true;
    status.toggleAttribute("data-open", false);
    hovering = false;
    if (!focused) return;
    focusedBefore?.focus({ preventScroll: true });
    if (document.activeElement !== focusedBefore) squares[active].square.focus({ preventScroll: true });
  }

  /** Runs only while nobody is pointing at the message or focused in it. */
  function startTimer(): void {
    clearTimeout(statusTimer);
    if (!statusTime || hovering || status.contains(document.activeElement)) return;
    statusTimer = window.setTimeout(() => say(""), statusTime);
  }

  /**
   * On narrow screens the message sits at the bottom of what the keyboard leaves visible,
   * or at the top when the text being typed is nearer the bottom.
   */
  function placeMessage(): void {
    if (!status.hasAttribute("data-open")) return;
    const typing = editing !== null ? squares[editing].square : document.activeElement === cardTitle ? cardTitle : null;
    const view = window.visualViewport;
    const top = view?.offsetTop ?? 0;
    const bottom = top + (view?.height ?? innerHeight);
    const box = typing?.getBoundingClientRect();
    status.toggleAttribute("data-top", box !== undefined && box.top - top > bottom - box.bottom);
    status.style.setProperty("--view-top", `${top}px`);
    status.style.setProperty("--view-bottom", `${Math.max(0, document.documentElement.clientHeight - bottom)}px`);
  }

  /** Remembers how to take back the change just made. Without a message, only the keyboard shortcut offers it. */
  function offerUndo(message: string, takeBack: () => string | void, deletion = false): void {
    last = { message, takeBack, deletion, pinned: deletion };
    if (message) showMessage(message, true, deletion ? 0 : UNDO_TIME);
  }

  function takeBackLast(): void {
    if (!last) return;
    const { takeBack } = last;
    last = null;
    const message = takeBack() ?? "Undone.";
    if (message) say(message);
  }

  /** Shows a warning, or clears it. A deleted card's warning stays until that is settled. */
  function warn(message: string): void {
    const text = message || (gone ? GONE : "");
    if (alertText.textContent !== text) alertText.textContent = text;
    get("keep").hidden = !gone;
  }

  /** Warns that the card on screen can't be replaced, and why. */
  function warnBlocked(message: string): void {
    warn(gone ? `${GONE} Keep it or delete it here first.` : message);
  }

  /** Checks storage itself, because a page that was asleep may have missed the event. */
  function noticeGone(): boolean {
    if (gone || shared !== null || !stored || !storage.missing(id)) return gone;
    gone = true;
    setUnsaved(true);
    warn("");
    drawSaved();
    return true;
  }

  /** The card is back in storage as it is on screen, so the two tabs are in step again. */
  function noticeReturned(): void {
    if (!gone || !storage.holds(id, state)) return;
    gone = false;
    setUnsaved(false);
    warn("");
  }

  function save(updated = Date.now()): void {
    if (noticeGone()) return;
    const saved = shared ? storage.saveSharedMarks(shared, state.marks) : storage.save(id, state, updated);
    if (saved && !shared) stored = true;
    setUnsaved(!saved);
    if (!saved) {
      warn(shared
        ? "This browser isn't saving your marks, so they will be gone when you leave."
        : NOT_SAVING);
    }
  }

  function setUnsaved(value: boolean): void {
    unsaved = value;
    if (value) window.addEventListener("beforeunload", confirmLeaving);
    else window.removeEventListener("beforeunload", confirmLeaving);
  }

  function confirmLeaving(event: BeforeUnloadEvent): void {
    if (!isKept()) event.preventDefault();
  }

  function hasNothingToLose(): boolean {
    return shared !== null || (isBlank(state) && !hasOwnMarks(state));
  }

  /** Every way of replacing the card on screen must check this first, or an unsaved card is gone. */
  function isKept(): boolean {
    return hasNothingToLose() || (!noticeGone() && isStored());
  }

  function isStored(): boolean {
    return storage.holds(id, state) || storage.save(id, state) || storage.holds(id, state);
  }

  const showSaved = savedCards(get("saved"), openSaved);
  const fonts = fontPicker(get("font"), get("font-list"), OWN_FONT, (name) => {
    if (name !== state.card.font) {
      wantedFont = null;
      commit(setCard({ font: name }), "Font changed.");
      return;
    }
    wantedFont = null;
    drawFont();
  }, () => {
    fontStatus.textContent = "The font list couldn't be loaded. Check your connection and try again.";
  });
  window.addEventListener("online", () => {
    if (state.card.font === (shownFont?.name ?? "")) return;
    wantedFont = null;
    drawFont();
  });

  const pen = document.createElement("canvas").getContext("2d");
  const coarse = matchMedia("(pointer: coarse)");

  function place(index: number): string {
    if (state.card.free && index === CENTER) return "Free center square";
    return `Row ${Math.floor(index / SIZE) + 1}, column ${(index % SIZE) + 1}`;
  }

  /** At the smallest size the row grows instead, so text is never cut off. */
  function fitSquare(index: number): void {
    const { square, text } = squares[index];
    const content = text.textContent ?? "";
    const styles = getComputedStyle(square);
    const width = square.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight);
    const row = parseFloat(getComputedStyle(grid).getPropertyValue("--row"));
    const height = row - parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom);
    if (!pen || !content || !(width > 0) || !(height > 0)) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    const narrow = width < 90;
    const min = Math.round((narrow ? 11 : 13) * rem);
    const wordMin = Math.round((narrow ? 10 : 11) * rem);
    const max = Math.max(min, Math.round(Math.min(23, width * 0.21) * rem));
    const { size, broken } = fitText(content, { width, height, max, min, lineHeight: 1.16, wordMin, brokenMax: min }, (piece, px) => {
      pen.font = `${styles.fontWeight} ${px}px ${styles.fontFamily}`;
      return pen.measureText(piece).width;
    });
    square.style.setProperty("--text-size", `${size}px`);
    square.toggleAttribute("data-broken", broken);
  }

  /** Narrow squares are taller than they are wide, which buys phones a readable size. */
  function fitAll(): void {
    const width = squares[0].square.clientWidth;
    if (!width) return;
    grid.style.setProperty("--row", `${Math.round(width < 90 ? width * 1.3 : width)}px`);
    squares.forEach((_, index) => fitSquare(index));
  }

  function drawSquare(index: number): void {
    const { square, place: label, text: field } = squares[index];
    const text = squareText(state.card, index);
    const marked = state.marks[index];
    const typing = editing === index;
    const before = field.textContent;
    showText(field, text, SQUARE_LIMIT);
    if (field.textContent !== before) fitSquare(index);
    label.textContent = typing ? "" : `${place(index)}: ${text ? "" : "empty"}`;
    square.toggleAttribute("data-marked", marked);
    square.toggleAttribute("data-editing", typing);
    square.toggleAttribute("data-fixed", mode === "edit" && !isMovable(state, index));
    square.toggleAttribute("data-carried", carrying?.from === "square" && carrying.index === index);
    if (typing) {
      square.removeAttribute("role");
      square.removeAttribute("tabindex");
      square.removeAttribute("aria-pressed");
      return;
    }
    square.setAttribute("role", "button");
    square.tabIndex = index === active ? 0 : -1;
    if (mode === "play") square.setAttribute("aria-pressed", String(marked));
    else square.removeAttribute("aria-pressed");
  }

  function drawGrid(): void {
    const { header } = state.card;
    grid.toggleAttribute("data-header", header);
    for (const letter of letters) letter.hidden = !header;
    squares.forEach((_, index) => drawSquare(index));
  }

  function drawColors(): void {
    const { colors } = state.card;
    const inks = cardInks(colors);
    for (const [name, value] of Object.entries({
      page: inks.page, square: inks.square, "square-hover": inks.squareHover, text: inks.text, muted: inks.muted,
      marked: inks.marked, "marked-hover": inks.markedHover, "on-marked": inks.onMarked, ring: inks.ring,
    })) root!.style.setProperty(`--card-${name}`, value);

    [...get("sets").children].forEach((made, index) => {
      made.setAttribute("aria-pressed", String(sameColors(COLOR_SETS[index].colors, colors)));
    });
    for (const input of get("parts").querySelectorAll("input")) input.value = colors[input.dataset.part as ColorPart];
    const warning = colorWarning(colors);
    if (get("color-warning").textContent !== warning) get("color-warning").textContent = warning;
  }

  function useFont(font: CardFont | null): void {
    shownFont = font;
    if (font) {
      root!.style.setProperty("--card-face", `"${font.name}"`);
      root!.style.setProperty("--card-weight", String(font.weight));
    } else {
      root!.style.removeProperty("--card-face");
      root!.style.removeProperty("--card-weight");
    }
    fitAll();
  }

  /** Loads the card's font if it isn't the one on screen. The site's own font shows until it arrives. */
  function drawFont(): void {
    const name = state.card.font;
    fonts.show(name);
    if (name === wantedFont) return;
    wantedFont = name;
    fontStatus.textContent = "";
    useFont(null);
    fontReady = name ? bringFont(name) : Promise.resolve();
  }

  /** A name that isn't on the list never reaches an address or a style. */
  async function bringFont(name: string): Promise<void> {
    const stale = () => wantedFont !== name;
    fontStatus.textContent = `Loading ${name}…`;
    try {
      const font = (await fontList()).find((entry) => entry.name === name);
      if (stale()) return;
      if (!font) {
        wantedFont = state.card.font = "";
        fonts.show("");
        fontStatus.textContent = "This card's font isn't on the list, so it uses the site's font.";
        return;
      }
      await loadFont(font, `${state.card.title}BINGO${visibleSquares(state.card).join("")}`);
      if (stale()) return;
      fontStatus.textContent = "";
      useFont(font);
    } catch {
      if (!stale()) fontStatus.textContent = `${name} couldn't be loaded, so the card is in the site's font for now. Check your connection, then pick it again.`;
    }
  }

  function drawTitle(): void {
    const editable = mode === "edit" && shared === null;
    showText(cardTitle, state.card.title || (editable ? "" : "Untitled card"), TITLE_LIMIT);
    cardTitle.toggleAttribute("data-untitled", !editable && !state.card.title);
    if (editable !== cardTitle.isContentEditable) setEditable(cardTitle, editable);
    if (editable) {
      cardTitle.setAttribute("role", "textbox");
      cardTitle.setAttribute("aria-label", "Title");
    } else {
      cardTitle.removeAttribute("role");
      cardTitle.removeAttribute("aria-label");
    }
    cardSection.setAttribute("aria-label", state.card.title || "Untitled card");
  }

  function drawIdeas(): void {
    activeIdea = Math.max(0, Math.min(activeIdea, state.ideas.length - 1));
    ideaList.replaceChildren(...state.ideas.map((idea, index) => {
      const made = button("bingo-idea", idea);
      made.dataset.idea = String(index);
      made.dir = "auto";
      made.tabIndex = index === activeIdea ? 0 : -1;
      made.toggleAttribute("data-carried", carrying?.from === "idea" && carrying.index === index);
      return made;
    }));
  }

  /** The line under the card says what to do next. */
  function drawHint(): void {
    const own = shared === null;
    const empty = carrying?.from === "square" && !pieceText(carrying);
    const text = empty ? "Moving an empty square. Choose a square to swap it with." : carrying
      ? `Moving “${pieceText(carrying)}”. Choose a square to put it on${carrying.from === "square" ? ", or put it in your ideas" : ""}.`
      : mode === "play" || !own ? (own ? "Select a square to mark it. Select it again to clear it." : "")
        : coarse.matches ? "Tap a square to type. Press and hold to drag it."
          : "Click a square to type. Drag it to move it.";
    if (hint.textContent !== text) hint.textContent = text;
    get("move").hidden = carrying !== null || mode !== "edit" || !own || !root!.hasAttribute("data-chosen") || !isMovable(state, active);
    get("to-ideas").hidden = carrying?.from !== "square" || !pieceText(carrying);
    get("delete-idea").hidden = carrying?.from !== "idea";
    get("cancel-move").hidden = carrying === null;
    get("keys").textContent = mode === "edit"
      ? "Use the arrow keys to move between squares. Press Enter to type, or Space to pick up a square and move it."
      : "Use the arrow keys to move between squares.";
    root!.toggleAttribute("data-carrying", carrying !== null);
  }

  /** Newest first, with the card on screen on top while this browser can't save it. */
  function drawSaved(): void {
    const cards = storage.list().map((card) => ({ ...card, open: card.id === id, saved: true }));
    if (unsaved && !isBlank(state)) {
      showSaved([{ id, state, updated: 0, open: true, saved: false }, ...cards.filter((card) => card.id !== id)]);
    } else showSaved(cards);
    get("delete").hidden = cards.length === 0 && isBlank(state);
  }

  function draw(): void {
    const own = shared === null;
    const { card } = state;
    root!.dataset.mode = mode;
    drawColors();
    drawTitle();
    drawGrid();
    drawFont();
    drawIdeas();
    drawHint();
    get("marks").hidden = !hasOwnMarks(state);
    get("shared").hidden = own;
    get("own").hidden = !own;
    get("cards").hidden = !own;
    tray.hidden = !own || mode !== "edit";
    for (const made of modeButtons) made.setAttribute("aria-pressed", String(made.dataset.setMode === mode));
    get("header").setAttribute("aria-pressed", String(card.header));
    get("free").setAttribute("aria-pressed", String(card.free));
    linkField.hidden = true;
    if (own) drawSaved();
  }

  /** Any change settles the last message: an old Undo must not overwrite newer work. */
  function changed(): void {
    beforeColor = null;
    last = null;
    say("");
    warn("");
    linkField.hidden = true;
    save();
    if (!shared) drawSaved();
  }

  function replaceState(next: BingoState): void {
    stopDragging();
    stopMoving();
    stopTyping();
    state = next;
    changed();
    draw();
  }

  function setCard(change: Partial<BingoState["card"]>): BingoState {
    return { ...state, card: { ...state.card, ...change } };
  }

  /** Makes a change that Undo can take back. */
  function commit(next: BingoState, message: string): void {
    const before = state;
    replaceState(next);
    offerUndo(message, () => replaceState(before));
  }

  function select(index: number): void {
    const previous = active;
    active = index;
    root!.toggleAttribute("data-chosen", true);
    drawSquare(previous);
    drawSquare(active);
    drawHint();
  }

  function focusSquare(index: number, options?: FocusOptions): void {
    select(index);
    squares[index].square.focus(options);
  }

  function toggleMark(index: number): void {
    const before = structuredClone(state);
    state.marks[index] = !state.marks[index];
    select(index);
    changed();
    offerUndo("", () => replaceState(before));
    get("marks").hidden = !hasOwnMarks(state);
  }

  /** Starts typing in a square, with the caret where it was clicked or at the end. */
  function type(index: number, point: { x: number; y: number } | null = null): void {
    if (editing === index) return;
    stopTyping();
    editing = index;
    const { text } = squares[index];
    setEditable(text, true);
    text.setAttribute("role", "textbox");
    text.setAttribute("aria-label", place(index));
    select(index);
    squareBefore = squareText(state.card, index);
    focusText(text, point);
    placeMessage();
  }

  function setText(card: BingoState["card"], index: number, text: string): void {
    if (card.free && index === CENTER) card.freeText = text;
    else card.squares[index] = text;
  }

  /** Makes what was typed one change, unless something newer already happened. */
  function offerTyping(restore: (card: BingoState["card"]) => void): void {
    if (last) return;
    const before = structuredClone(state);
    restore(before.card);
    offerUndo("", () => replaceState(before));
  }

  function stopTyping(): void {
    if (editing === null) return;
    const index = editing;
    editing = null;
    const { text } = squares[index];
    setEditable(text, false);
    text.removeAttribute("role");
    text.removeAttribute("aria-label");
    const value = squareText(state.card, index);
    if (text.textContent !== value) text.textContent = value;
    drawSquare(index);
    fitSquare(index);
    const from = squareBefore;
    squareBefore = null;
    if (from !== null && from !== value) offerTyping((card) => setText(card, index, from));
  }

  /** Enter skips the free center, which already has its text. */
  function step(from: number, by: 1 | -1): void {
    const stops = squares.map((_, index) => index).filter((index) => isMovable(state, index) || index === from);
    type(stops[(stops.indexOf(from) + by + stops.length) % stops.length]);
  }

  makePlainText(cardTitle, {
    limit: TITLE_LIMIT,
    changed(text) {
      state.card.title = text;
      cardSection.setAttribute("aria-label", text || "Untitled card");
      changed();
    },
    cut: () => say(`Titles can be up to ${TITLE_LIMIT} characters, so the end was left off.`),
    enter: () => type(0),
    escape: () => cardTitle.blur(),
  });
  cardTitle.enterKeyHint = "next";
  cardTitle.addEventListener("focus", () => {
    titleBefore = state.card.title;
    placeMessage();
  });
  cardTitle.addEventListener("blur", () => {
    const from = titleBefore;
    titleBefore = null;
    if (from !== null && from !== state.card.title) offerTyping((card) => {
      card.title = from;
    });
  });

  squares.forEach(({ text }, index) => {
    makePlainText(text, {
      limit: SQUARE_LIMIT,
      changed(value) {
        if (editing !== index) return;
        setText(state.card, index, value);
        fitSquare(index);
        changed();
      },
      cut: () => say(`Squares can be up to ${SQUARE_LIMIT} characters, so the end was left off.`),
      enter: (backwards) => step(index, backwards ? -1 : 1),
      escape() {
        stopTyping();
        focusSquare(index);
      },
    });
    text.addEventListener("blur", () => {
      if (editing === index && document.activeElement !== text) stopTyping();
    });
  });

  function pieceText(piece: Piece): string {
    const text = piece.from === "square" ? state.card.squares[piece.index] : state.ideas[piece.index];
    return text || (piece.from === "square" ? "" : "Idea");
  }

  /** Puts a piece down, dragged or not, and says what happened. */
  function putDown(piece: Piece, target: Target): void {
    const result = drop(state, piece, target);
    if (!result) {
      stopMoving();
      say(target !== "tray" && !isMovable(state, target) ? "The free square stays where it is." : "Put back.");
      return;
    }
    commit(result.state, result.message);
  }

  /** Picks up a square or idea for someone who isn't dragging. */
  function pickUp(piece: Piece): void {
    stopDragging();
    stopTyping();
    stopMoving();
    carrying = piece;
    draw();
    if (piece.from === "square") focusSquare(piece.index);
    else focusSquare(isMovable(state, active) ? active : 0);
  }

  function stopMoving(): void {
    if (!carrying) return;
    const { from, index } = carrying;
    carrying = null;
    if (from === "square") drawSquare(index);
    else ideaList.children[index]?.removeAttribute("data-carried");
    drawHint();
  }

  function cancelMoving(): void {
    if (!carrying) return;
    const { from, index } = carrying;
    stopMoving();
    say("Put back.");
    if (from === "square") focusSquare(index);
    else (ideaList.children[index] as HTMLElement | undefined)?.focus();
  }

  function putDownCarried(target: Target): void {
    if (!carrying) return;
    putDown(carrying, target);
    if (target !== "tray") focusSquare(target);
    else focusSquare(active);
  }

  function choose(index: number, point: { x: number; y: number } | null = null): void {
    if (mode === "play") toggleMark(index);
    else if (carrying) putDownCarried(index);
    else type(index, point);
  }

  const squareAt = (target: EventTarget | null): number | null => {
    const found = target instanceof Element ? target.closest<HTMLElement>(".bingo-square") : null;
    return found && grid.contains(found) ? Number(found.dataset.square) : null;
  };
  const ideaAt = (target: EventTarget | null): number | null => {
    const found = target instanceof Element ? target.closest<HTMLElement>(".bingo-idea") : null;
    return found ? Number(found.dataset.idea) : null;
  };

  /** Pressing the empty part of a square being typed in must not end the typing. */
  grid.addEventListener("mousedown", (event) => {
    if (editing !== null && squareAt(event.target) === editing && event.target !== squares[editing].text) event.preventDefault();
  });
  grid.addEventListener("click", (event) => {
    const index = squareAt(event.target);
    if (index !== null && index !== editing) choose(index, event.detail ? { x: event.clientX, y: event.clientY } : null);
  });
  grid.addEventListener("focusin", (event) => {
    const index = squareAt(event.target);
    if (index !== null && index !== active) select(index);
  });

  function neighbor(index: number, key: string): Target | null {
    const column = index % SIZE;
    if (key === "ArrowDown" && index >= SQUARES - SIZE && carrying?.from === "square" && pieceText(carrying)) return "tray";
    return {
      ArrowLeft: column > 0 ? index - 1 : index,
      ArrowRight: column < SIZE - 1 ? index + 1 : index,
      ArrowUp: index >= SIZE ? index - SIZE : index,
      ArrowDown: index < SQUARES - SIZE ? index + SIZE : index,
      Home: index - column,
      End: index - column + SIZE - 1,
    }[key] ?? null;
  }

  grid.addEventListener("keydown", (event) => {
    if (editing !== null || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (event.repeat) return;
      if (mode === "edit" && event.key === " " && !carrying) {
        if (isMovable(state, active)) pickUp({ from: "square", index: active });
        else say("The free square stays where it is.");
      } else choose(active);
      return;
    }
    const target = neighbor(active, event.key);
    if (target === null) return;
    event.preventDefault();
    if (target === "tray") tray.focus();
    else focusSquare(target);
  });

  tray.addEventListener("keydown", (event) => {
    if (event.target !== tray || !carrying) return;
    if (event.key === "Enter" || event.key === " ") putDownCarried("tray");
    else if (event.key === "ArrowUp") focusSquare(active);
    else return;
    event.preventDefault();
  });
  tray.addEventListener("click", (event) => {
    if (carrying?.from === "square" && pieceText(carrying) && !(event.target as Element).closest(".bingo-add, #bingo-fill")) {
      putDownCarried("tray");
      return;
    }
    const index = ideaAt(event.target);
    if (index === null) return;
    if (carrying?.index === index) cancelMoving();
    else pickUp({ from: "idea", index });
  });
  ideaList.addEventListener("keydown", (event) => {
    const index = ideaAt(event.target);
    if (index === null || event.altKey || event.ctrlKey || event.metaKey) return;
    const last = state.ideas.length - 1;
    const next = {
      ArrowLeft: index - 1, ArrowUp: index - 1, ArrowRight: index + 1, ArrowDown: index + 1, Home: 0, End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    (ideaList.children[index] as HTMLElement).tabIndex = -1;
    activeIdea = Math.max(0, Math.min(last, next));
    const idea = ideaList.children[activeIdea] as HTMLElement;
    idea.tabIndex = 0;
    idea.focus();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !carrying) return;
    event.preventDefault();
    cancelMoving();
  });

  get("move").addEventListener("click", () => pickUp({ from: "square", index: active }));
  get("to-ideas").addEventListener("click", () => putDownCarried("tray"));
  get("cancel-move").addEventListener("click", cancelMoving);
  get("delete-idea").addEventListener("click", () => {
    if (carrying?.from !== "idea") return;
    const { index } = carrying;
    commit({ ...state, ideas: state.ideas.filter((_, at) => at !== index) }, "Idea deleted.");
    ((ideaList.children[activeIdea] ?? get("fill")) as HTMLElement).focus();
  });

  const stopDragging = enableDragging<Piece>(root, {
    source(pressed) {
      if (mode !== "edit" || shared !== null || carrying) return null;
      const index = squareAt(pressed);
      if (index !== null) {
        return index !== editing && isMovable(state, index) ? { element: squares[index].square, item: { from: "square", index } } : null;
      }
      const idea = ideaAt(pressed);
      return idea === null ? null : { element: ideaList.children[idea] as HTMLElement, item: { from: "idea", index: idea } };
    },
    target(under, piece) {
      const index = squareAt(under);
      if (index !== null) return isMovable(state, index) && !(piece.from === "square" && piece.index === index) ? squares[index].square : null;
      return piece.from === "square" && pieceText(piece) && tray.contains(under) ? tray : null;
    },
    lifted: stopTyping,
    dropped: (piece, target) => putDown(piece, target === tray ? "tray" : Number(target.dataset.square)),
  });

  function showAddError(message: string): void {
    addError.textContent = message;
    if (message) addInput.setAttribute("aria-invalid", "true");
    else addInput.removeAttribute("aria-invalid");
  }

  function add(source: string): boolean {
    try {
      const ideas = parseList(source, Math.max(0, IDEAS_LIMIT - state.ideas.length));
      const next = addIdeas(state, ideas);
      commit(next, ideas.length === 1 ? "Added to your ideas." : `Added ${ideas.length} ideas.`);
      showAddError("");
      justAdded = true;
      return true;
    } catch (error) {
      if (!(error instanceof BingoError)) throw error;
      showAddError(error.message);
      return false;
    }
  }

  get("add-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (addInput.value.trim() && add(addInput.value)) addInput.value = "";
    addInput.focus();
  });
  addInput.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (text.split(/[\r\n\u2028\u2029]+/).filter((line) => line.trim()).length < 2) return;
    event.preventDefault();
    add(text);
  });
  addInput.addEventListener("input", () => {
    justAdded = false;
    showAddError("");
  });

  get("fill").addEventListener("click", () => {
    try {
      const { state: next, message } = fillEmpty(state);
      commit(next, message);
    } catch (error) {
      if (!(error instanceof BingoError)) throw error;
      say(error.message);
    }
  });

  for (const made of modeButtons) {
    made.addEventListener("click", () => {
      if (mode === made.dataset.setMode) return;
      stopMoving();
      stopTyping();
      mode = made.dataset.setMode as Mode;
      root.removeAttribute("data-chosen");
      draw();
    });
  }

  /** The browser's picker reports every shade on the way, so Undo returns to where the run began. */
  function setColors(colors: CardColors): void {
    if (sameColors(colors, state.card.colors)) return;
    const before = beforeColor ?? state;
    replaceState(setCard({ colors }));
    beforeColor = before;
    offerUndo("Colors changed.", () => replaceState(before));
  }

  get("sets").append(...COLOR_SETS.map(({ name, colors }) => {
    const made = button("bingo-set");
    made.title = name;
    made.setAttribute("aria-label", name);
    for (const color of [colors.background, colors.text, colors.marked]) {
      const stripe = element("span", "");
      stripe.style.backgroundColor = color;
      made.append(stripe);
    }
    made.addEventListener("click", () => {
      beforeColor = null;
      setColors({ ...colors });
      beforeColor = null;
    });
    return made;
  }));
  get("parts").append(...PARTS.map(({ part, name }) => {
    const label = element("label", "bingo-part");
    const input = document.createElement("input");
    input.type = "color";
    input.dataset.part = part;
    input.addEventListener("input", () => {
      const color = parseHex(input.value);
      if (color) setColors({ ...state.card.colors, [part]: color });
    });
    input.addEventListener("change", () => {
      beforeColor = null;
    });
    label.append(input, element("span", "", name));
    return label;
  }));

  get("header").addEventListener("click", () => commit(setCard({ header: !state.card.header }), ""));
  get("free").addEventListener("click", () => commit(setFree(state, !state.card.free), ""));
  get("shuffle").addEventListener("click", () => commit(shuffle(state), "Shuffled."));

  get("clear-marks").addEventListener("click", () => {
    commit({ ...state, marks: startingMarks(state.card) }, "Marks cleared.");
    focusSquare(active);
  });

  undoButton.addEventListener("click", () => {
    takeBackLast();
    squares[active].square.focus({ preventScroll: true });
  });
  dismiss.addEventListener("click", () => {
    if (last && !undoButton.hidden) last.pinned = false;
    say("");
  });
  status.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch") return;
    hovering = true;
    startTimer();
  });
  status.addEventListener("pointerleave", () => {
    hovering = false;
    startTimer();
  });
  status.addEventListener("focusin", (event) => {
    const from = event.relatedTarget;
    if (from instanceof HTMLElement && !status.contains(from)) focusedBefore = from;
    startTimer();
  });
  status.addEventListener("focusout", (event) => {
    if (event.relatedTarget instanceof Node && status.contains(event.relatedTarget)) return;
    window.setTimeout(startTimer);
  });
  for (const target of [window, window.visualViewport]) {
    target?.addEventListener("scroll", placeMessage);
    target?.addEventListener("resize", placeMessage);
  }

  /** Whether someone may be typing here. The font box only takes text while its list is open. */
  function takesText(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement) || (target === addInput && justAdded)) return false;
    return target.isContentEditable
      || target.matches("input:not([type=color], [type=checkbox], [readonly], [role=combobox][aria-expanded=false])");
  }

  /** Text fields keep the browser's own undo. Elsewhere it would quietly reach back into text typed earlier. */
  document.addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
    if (dialog.open || takesText(event.target)) return;
    event.preventDefault();
    justAdded = false;
    if (event.repeat || !last) return;
    const focused = document.activeElement;
    takeBackLast();
    if (focused !== document.body && document.activeElement === document.body) squares[active].square.focus({ preventScroll: true });
  });

  get("share").addEventListener("click", async () => {
    warn("");
    const withMarks = includeMarks.checked && hasOwnMarks(state);
    const url = home + encodeShare(state, withMarks);
    try {
      await navigator.clipboard.writeText(url);
      linkField.hidden = true;
      say(withMarks ? "Link copied, with your marks." : "Link copied.");
    } catch {
      link.value = url;
      linkField.hidden = false;
      link.focus();
      link.select();
      say("This browser blocked copying. The link is selected, so copy it from the box.");
    }
  });
  link.addEventListener("focus", () => link.select());

  const download = get<HTMLButtonElement>("download");
  let drawing = false;
  download.addEventListener("click", async () => {
    if (drawing) return;
    drawing = true;
    warn("");
    download.setAttribute("aria-disabled", "true");
    try {
      const { cardImage } = await import("./image");
      await fontReady;
      const size = IMAGE_SIZES.find((entry) => entry.id === imageSize.value) ?? IMAGE_SIZES[0];
      const { blob, fellBack } = await cardImage(state, size, shownFont);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = imageName(state.card.title);
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      say(fellBack
        ? "Image ready, in the site's font because the card's font didn't finish loading."
        : "Image ready. Look in your downloads.");
    } catch {
      warn("The image couldn't be made. Try again, or take a screenshot of the card.");
    } finally {
      drawing = false;
      download.removeAttribute("aria-disabled");
    }
  });

  /** Shows one of the visitor's own cards. There is nothing to play on a blank one. */
  function open(next: string, nextState: BingoState): void {
    settle();
    shared = null;
    id = next;
    state = nextState;
    stored = !storage.missing(id);
    if (gone) {
      gone = false;
      warn("");
    }
    setUnsaved(false);
    if (isBlank(state)) mode = "edit";
    includeMarks.checked = false;
    draw();
  }

  /** Lets go of anything half done before another card takes the screen. */
  function settle(): void {
    stopDragging();
    stopMoving();
    stopTyping();
    fonts.close();
    beforeColor = null;
    titleBefore = null;
    if (!last?.deletion) last = null;
    active = 0;
    activeIdea = 0;
    root!.removeAttribute("data-chosen");
    showAddError("");
  }

  function openCurrent(): void {
    const current = storage.current();
    if (current) open(current.id, current.state);
    else open(newId(), blankState());
  }

  /** Starts at the title, unless there is an Undo on offer: the shortcut for it doesn't work in a text field. */
  function focusCard(): void {
    if (mode === "edit" && !last) focusText(cardTitle);
    else squares[active].square.focus({ preventScroll: true });
    cardSection.scrollIntoView({ block: "nearest" });
  }

  function openSaved(chosen: string): void {
    if (chosen === id && shared === null) return;
    say("");
    warn("");
    if (!isKept()) {
      warnBlocked("This browser can't save this card, so switching cards would lose it. Copy a share link first, then reload the page.");
      return;
    }
    const card = storage.load(chosen);
    if (!card) {
      drawSaved();
      return;
    }
    storage.use(card.id);
    open(card.id, card.state);
  }

  get("new").addEventListener("click", () => {
    say("");
    warn("");
    if (!isKept()) {
      warnBlocked("This browser can't save cards, so a new one would replace this card. Copy a share link first, then reload the page.");
      return;
    }
    mode = "edit";
    open(newId(), blankState());
    focusCard();
  });

  get("duplicate").addEventListener("click", () => {
    say("");
    warn("");
    if (!isKept()) {
      warnBlocked("This browser can't save cards, so there is no room for a copy.");
      return;
    }
    const copy = structuredClone(state);
    if (copy.card.title) copy.card.title = fieldText(`${clampText(copy.card.title, TITLE_LIMIT - 5)} copy`, TITLE_LIMIT);
    const copyId = newId();
    if (!storage.save(copyId, copy)) {
      storage.remove(copyId);
      warn("This browser has no room to save another card.");
      return;
    }
    open(copyId, copy);
    say("This is the copy. The first card is still in your list.");
    focusCard();
  });

  interface Removed {
    id: string;
    state: BingoState;
    mode: Mode;
    updated: number | undefined;
  }

  const nameOf = (removed: Removed) => `“${removed.state.card.title || "Untitled card"}”`;

  function offerDeletion(removed: Removed): void {
    offerUndo(`Deleted ${nameOf(removed)}.`, () => bringBack(removed), true);
  }

  /**
   * Puts a deleted card back in storage with the date it had, beside any other version saved meanwhile.
   * It also opens, unless that would lose the card on screen.
   */
  function bringBack(removed: Removed): string | void {
    if (!storage.missing(removed.id) && !storage.holds(removed.id, removed.state)) removed.id = newId();
    if (isKept()) {
      if (shared !== null) history.pushState(null, "", home);
      mode = removed.mode;
      open(removed.id, removed.state);
      warn("");
      save(removed.updated);
      drawSaved();
      return;
    }
    if (storage.save(removed.id, removed.state, removed.updated)) {
      drawSaved();
      warn(gone ? "" : NOT_SAVING);
      return `${nameOf(removed)} is back in your cards.`;
    }
    offerDeletion(removed);
    warn(`This browser can't save cards, so bringing back ${nameOf(removed)} would replace this card.`);
    return "";
  }

  /** When another tab already deleted this card, anything stored under its name now is that tab's. */
  get("delete").addEventListener("click", () => {
    const removed: Removed = { id, state, mode, updated: unsaved ? Date.now() : storage.load(id)?.updated };
    const blank = hasNothingToLose();
    if (!noticeGone()) storage.remove(id);
    warn("");
    openCurrent();
    if (!blank) offerDeletion(removed);
    focusCard();
  });

  /** The shared card stays one step back in history, with its own marks. */
  get("copy-card").addEventListener("click", () => {
    const copy = structuredClone(state);
    history.pushState(null, "", home);
    mode = "edit";
    open(newId(), copy);
    warn("");
    save();
    drawSaved();
    say("This copy is yours. The shared card hasn't changed.");
    focusCard();
  });

  /**
   * If the browser refuses the tool, everything on the page still works by hand.
   * A page kept for the back button comes back with its tool still registered.
   */
  registerTool(prefillTool((card) => {
    const next = freshState(card);
    const nextId = newId();
    const nothingToLose = hasNothingToLose();
    if (!isKept()) {
      throw new BingoError(gone
        ? "Nothing was changed. The card on screen was deleted in another tab, and the person hasn't chosen whether to keep it."
        : "Nothing was changed. This browser can't save cards, so a new one would replace the card on screen.");
    }
    const saved = storage.save(nextId, next);
    if (!saved && !nothingToLose) {
      storage.remove(nextId);
      throw new BingoError("Nothing was changed. This browser has no room to save another card.");
    }
    if (shared !== null) history.pushState(null, "", home);
    mode = "edit";
    warn(saved ? "" : NOT_SAVING);
    open(nextId, next);
    setUnsaved(!saved);
    drawSaved();
    say("An assistant filled in this card. Nothing has been shared.");
    return saved;
  })).then((remove) => {
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) remove?.();
    });
  }).catch(() => undefined);

  /** Follows a change saved in another tab, unless this tab has something it couldn't store. */
  window.addEventListener("storage", (event) => {
    if (!shared && storage.isCardKey(event.key)) {
      if (noticeGone()) noticeReturned();
      drawSaved();
    }
    if (unsaved) return;
    if (shared) {
      const marks = storage.isSharedKey(event.key) ? storage.sharedMarks(shared) : null;
      if (!marks || marks.every((marked, index) => marked === state.marks[index])) return;
      state.marks = marks;
    } else {
      const card = storage.isCardKey(event.key, id) ? storage.load(id) : null;
      if (!card) return;
      stopDragging();
      stopMoving();
      beforeColor = squareBefore = titleBefore = null;
      state = card.state;
    }
    if (last && !last.deletion) {
      last = null;
      say("");
    }
    draw();
  });

  /** If the card came back changed meanwhile, this one is kept beside it. */
  get("keep").addEventListener("click", () => {
    if (!storage.missing(id)) id = newId();
    gone = stored = false;
    warn("");
    save();
    drawSaved();
    if (!unsaved) say("Kept.");
    squares[active].square.focus({ preventScroll: true });
  });

  /** Keeps each part of a command in one piece where it fits, and breaks a longer one after its "=". */
  for (const command of dialog.querySelectorAll("code")) {
    const wrap = (...content: (string | Node)[]) => {
      const part = document.createElement("span");
      part.append(...content);
      return part;
    };
    const words = command.textContent!.split(" ").map((word) => wrap(...word.replace("=--", "= --").split(" ").map((piece) => wrap(piece))));
    command.replaceChildren(...words.flatMap((word, index) => index ? [" ", word] : [word]));
  }

  get("mcp").addEventListener("click", () => {
    get("dialog-status").textContent = "";
    dialog.showModal();
  });
  get("dialog-close").addEventListener("click", () => dialog.close());
  for (const made of dialog.querySelectorAll<HTMLButtonElement>("[data-copy]")) {
    made.addEventListener("click", async () => {
      const command = document.getElementById(made.dataset.copy!)!;
      try {
        await navigator.clipboard.writeText(command.textContent ?? "");
        get("dialog-status").textContent = "Copied.";
      } catch {
        getSelection()?.selectAllChildren(command);
        get("dialog-status").textContent = "This browser blocked copying. The command is selected, so copy it from there.";
      }
    });
  }

  get<HTMLAnchorElement>("home").href = home;

  /**
   * Shows what the address asks for. When an unsaved card blocks a shared one, the entry is
   * replaced, not pushed: a new entry each time would trap the Back button here.
   */
  function route(): void {
    /** The visitor's own card is already on screen, and may not be stored. */
    const own = root!.hasAttribute("data-ready") && shared === null;
    if (!isShareHash(location.hash)) {
      if (own) return;
      say("");
      warn("");
      mode = "edit";
      openCurrent();
      return;
    }
    say("");
    warn("");
    let card: BingoState;
    try {
      card = decodeShare(location.hash);
    } catch (error) {
      if (!(error instanceof BingoError)) throw error;
      history.replaceState(null, "", home);
      if (!own) {
        mode = "edit";
        openCurrent();
      }
      warn(error.message);
      return;
    }
    if (own && !isKept()) {
      history.replaceState(null, "", home);
      warnBlocked("This browser can't save your card, so opening the shared one here would lose it. Open that link in a new tab.");
      return;
    }
    settle();
    gone = false;
    warn("");
    setUnsaved(false);
    shared = location.hash;
    state = { ...card, marks: storage.sharedMarks(shared) ?? card.marks };
    mode = "play";
    includeMarks.checked = false;
    draw();
  }

  window.addEventListener("popstate", route);
  route();
  root.setAttribute("data-ready", "");
  fitAll();
  let width = grid.clientWidth;
  new ResizeObserver(() => {
    if (grid.clientWidth === width) return;
    width = grid.clientWidth;
    fitAll();
  }).observe(grid);
  coarse.addEventListener("change", drawHint);
  void document.fonts.ready.then(fitAll);
  document.fonts.addEventListener("loadingdone", fitAll);
}

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
