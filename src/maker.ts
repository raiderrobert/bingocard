import {
  BingoError, blankState, CENTER, clampText, cleanText, DEFAULT_FREE_TEXT, decodeShare, encodeShare, fieldText,
  fillCard, fitText, hasOwnMarks, imageName, isBlank, isShareHash, isTooLong, parseList, SIZE, SQUARE_LIMIT, SQUARES,
  startingMarks, TITLE_LIMIT, visibleSquares, type BingoState,
} from "./card";
import { BingoStorage } from "./storage";
import { prefillTool } from "./prefill";
import { registerTool } from "./webmcp";

type Mode = "edit" | "mark";

/** Where this build is hosted, for example https://example.com/bingo/ */
const home = new URL(import.meta.env.BASE_URL, location.origin).href;

function localStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Card text only ever reaches the page through textContent and value, never as markup. */
export function mountBingo(): void {
  const root = document.getElementById("bingo");
  if (!root) return;
  const get = <T extends HTMLElement>(id: string) => document.getElementById(`bingo-${id}`) as T;

  const cardTitle = get("card-title");
  const grid = get("grid");
  const texts: HTMLElement[] = [];
  const buttons = Array.from({ length: SQUARES }, (_, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bingo-square";
    button.dataset.square = String(index);
    const place = document.createElement("span");
    place.className = "sr-only";
    place.textContent = `Row ${Math.floor(index / SIZE) + 1}, column ${(index % SIZE) + 1}: `;
    const text = document.createElement("span");
    text.className = "bingo-text";
    text.dir = "auto";
    button.append(place, text);
    texts.push(text);
    return button;
  });
  grid.append(...buttons);
  const titleInput = get<HTMLInputElement>("title-input");
  const squareInput = get<HTMLTextAreaElement>("square-input");
  const squareLabel = get("square-label");
  const freeInput = get<HTMLInputElement>("free");
  const listInput = get<HTMLTextAreaElement>("list-input");
  const listError = get("list-error");
  const includeMarks = get<HTMLInputElement>("include-marks");
  const picker = get<HTMLSelectElement>("picker");
  const linkField = get("link-field");
  const link = get<HTMLInputElement>("link");
  const alertText = get("alert");
  const status = get("status");
  const statusText = get("status-text");
  const undoButton = get<HTMLButtonElement>("undo");
  const modeButtons = [...root.querySelectorAll<HTMLButtonElement>("[data-set-mode]")];

  const storage = new BingoStorage(localStore());
  let id = newId();
  let state = blankState();
  /** The fragment of the shared card on screen, or null for the visitor's own card. */
  let shared: string | null = null;
  let mode: Mode = "edit";
  let active = 0;
  let undo: (() => void) | null = null;
  let statusTimer = 0;
  /** The last change on screen could not be stored. */
  let unsaved = false;

  // --- Messages ---

  function say(message: string, undoAction: (() => void) | null = null): void {
    clearTimeout(statusTimer);
    statusText.textContent = message;
    status.toggleAttribute("data-open", message !== "");
    undo = undoAction;
    undoButton.hidden = !undoAction;
    if (message && !undoAction) statusTimer = window.setTimeout(() => say(""), 8000);
  }

  function warn(message: string): void {
    alertText.textContent = message;
  }

  // --- Saving ---

  function save(): void {
    const saved = shared ? storage.saveSharedMarks(shared, state.marks) : storage.save(id, state);
    setUnsaved(!saved);
    if (!saved) {
      warn(shared
        ? "This browser isn't saving your marks, so they will be gone when you leave."
        : "This browser isn't saving your card. Copy a share link before you leave.");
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
    return hasNothingToLose() || storage.holds(id, state) || storage.save(id, state) || storage.holds(id, state);
  }

  // --- Drawing ---

  const pen = document.createElement("canvas").getContext("2d");

  function fitSquare(index: number): void {
    const button = buttons[index];
    const text = texts[index].textContent ?? "";
    const styles = getComputedStyle(button);
    const width = button.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight);
    const row = parseFloat(getComputedStyle(grid).getPropertyValue("--row"));
    const height = row - parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom);
    if (!pen || !text || !(width > 0) || !(height > 0)) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    const narrow = width < 90;
    const min = Math.round((narrow ? 11 : 13) * rem);
    const wordMin = Math.round((narrow ? 10 : 11) * rem);
    const max = Math.max(min, Math.round(Math.min(23, width * 0.21) * rem));
    const { size, broken } = fitText(text, { width, height, max, min, lineHeight: 1.16, wordMin, brokenMax: min }, (part, px) => {
      pen.font = `600 ${px}px ${styles.fontFamily}`;
      return pen.measureText(part).width;
    });
    // At the smallest size the row grows instead, so text is never cut off.
    button.style.setProperty("--text-size", `${size}px`);
    button.toggleAttribute("data-broken", broken);
  }

  function fitAll(): void {
    const width = buttons[0].clientWidth;
    if (!width) return;
    // Narrow squares are taller than they are wide, which buys phones a readable size.
    grid.style.setProperty("--row", `${Math.round(width < 90 ? width * 1.3 : width)}px`);
    buttons.forEach((_, index) => fitSquare(index));
  }

  function drawSquare(index: number): void {
    const text = visibleSquares(state.card)[index];
    const marked = state.marks[index];
    const button = buttons[index];
    if (texts[index].textContent !== text) {
      texts[index].textContent = text;
      fitSquare(index);
    }
    button.toggleAttribute("data-marked", marked);
    if (mode === "mark") {
      button.setAttribute("aria-pressed", String(marked));
      button.removeAttribute("aria-current");
    } else {
      button.removeAttribute("aria-pressed");
      if (index === active) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
    button.tabIndex = index === active ? 0 : -1;
  }

  function drawTitle(): void {
    cardTitle.textContent = state.card.title || "Untitled card";
    cardTitle.toggleAttribute("data-empty", !state.card.title);
  }

  function drawActive(): void {
    const row = Math.floor(active / SIZE) + 1;
    const column = (active % SIZE) + 1;
    squareLabel.textContent = state.card.free && active === CENTER ? "Free center square" : `Row ${row}, column ${column}`;
    squareInput.value = visibleSquares(state.card)[active];
  }

  function drawMarkOptions(): void {
    const marked = hasOwnMarks(state);
    get("marks-option").hidden = !marked;
    get("clear-marks").hidden = !marked;
  }

  function drawPicker(): void {
    const cards = storage.list();
    const options = cards.map((card) => new Option(card.state.card.title || "Untitled card", card.id));
    if (!cards.some((card) => card.id === id)) options.unshift(new Option(state.card.title || "New card", id));
    picker.replaceChildren(...options);
    picker.value = id;
    get("picker-field").hidden = options.length < 2;
    get("delete").hidden = cards.length === 0;
  }

  function draw(): void {
    root!.dataset.mode = mode;
    drawTitle();
    buttons.forEach((_, index) => drawSquare(index));
    titleInput.value = state.card.title;
    freeInput.checked = state.card.free;
    drawActive();
    drawMarkOptions();
    get("shared").hidden = shared === null;
    get("own").hidden = shared !== null;
    get("cards").hidden = shared !== null;
    get("editor").hidden = mode !== "edit";
    get("mark-help").hidden = mode !== "mark";
    for (const button of modeButtons) button.setAttribute("aria-pressed", String(button.dataset.setMode === mode));
    linkField.hidden = true;
    if (shared === null) drawPicker();
  }

  // --- Changing the card ---

  /** Any change settles the last message: an old Undo must not overwrite newer work. */
  function changed(): void {
    say("");
    warn("");
    linkField.hidden = true;
    save();
    if (!shared) drawPicker();
  }

  function replaceState(next: BingoState): void {
    state = next;
    changed();
    draw();
  }

  function select(index: number): void {
    const previous = active;
    active = index;
    drawSquare(previous);
    drawSquare(active);
    drawActive();
  }

  function toggleMark(index: number): void {
    state.marks[index] = !state.marks[index];
    select(index);
    changed();
    drawMarkOptions();
  }

  function setSquareText(index: number, text: string): void {
    if (state.card.free && index === CENTER) state.card.freeText = text;
    else state.card.squares[index] = text;
    drawSquare(index);
  }

  /** Reads a field, trimming anything past the limit without disturbing an unfinished IME entry. */
  function readField(field: HTMLInputElement | HTMLTextAreaElement, limit: number, event: Event): string {
    const long = isTooLong(field.value, limit);
    if (long && !(event as InputEvent).isComposing) field.value = clampText(cleanText(field.value), limit);
    return fieldText(field.value, limit);
  }

  function onField(field: HTMLInputElement | HTMLTextAreaElement, limit: number, name: string, apply: (text: string) => void): void {
    const update = (event: Event) => {
      const long = isTooLong(field.value, limit);
      apply(readField(field, limit, event));
      changed();
      if (long) say(`${name} can be up to ${limit} characters, so the end was left off.`);
    };
    field.addEventListener("input", update);
    field.addEventListener("compositionend", update);
  }

  onField(titleInput, TITLE_LIMIT, "Titles", (text) => {
    state.card.title = text;
    drawTitle();
  });
  onField(squareInput, SQUARE_LIMIT, "Squares", (text) => setSquareText(active, text));

  squareInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    step(event.shiftKey ? -1 : 1);
  });

  function step(by: number): void {
    select((active + by + SQUARES) % SQUARES);
    squareInput.focus();
    squareInput.select();
  }
  get("previous").addEventListener("click", () => step(-1));
  get("next").addEventListener("click", () => step(1));

  freeInput.addEventListener("change", () => {
    state.card.free = freeInput.checked;
    if (state.card.free && !state.card.freeText) state.card.freeText = DEFAULT_FREE_TEXT;
    state.marks[CENTER] = state.card.free;
    // Selecting the center puts its wording in the square field, ready to change.
    select(CENTER);
    changed();
    drawMarkOptions();
  });

  buttons.forEach((button, index) => {
    button.addEventListener("click", () => {
      if (mode === "mark") {
        toggleMark(index);
        return;
      }
      select(index);
      squareInput.focus();
      squareInput.select();
    });
  });

  grid.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const column = active % SIZE;
    const target = {
      ArrowLeft: column > 0 ? active - 1 : active,
      ArrowRight: column < SIZE - 1 ? active + 1 : active,
      ArrowUp: active >= SIZE ? active - SIZE : active,
      ArrowDown: active < SQUARES - SIZE ? active + SIZE : active,
      Home: active - column,
      End: active - column + SIZE - 1,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    select(target);
    buttons[target].focus();
  });

  for (const button of modeButtons) {
    button.addEventListener("click", () => {
      mode = button.dataset.setMode as Mode;
      draw();
    });
  }

  get("fill").addEventListener("click", () => {
    listError.textContent = "";
    listInput.removeAttribute("aria-invalid");
    const room = state.card.free ? SQUARES - 1 : SQUARES;
    let items: string[];
    try {
      items = parseList(listInput.value, room);
    } catch (error) {
      if (!(error instanceof BingoError)) throw error;
      listError.textContent = error.message;
      listInput.setAttribute("aria-invalid", "true");
      listInput.focus();
      return;
    }
    const before = structuredClone(state);
    const pasted = listInput.value;
    const card = fillCard(state.card, items);
    replaceState({ card, marks: startingMarks(card) });
    listInput.value = "";
    const blank = room - items.length;
    say(blank ? `Filled ${items.length} ${items.length === 1 ? "square" : "squares"}. ${blank} still blank.` : "Filled the whole card.", () => {
      replaceState(before);
      listInput.value = pasted;
    });
  });
  listInput.addEventListener("input", () => {
    listError.textContent = "";
    listInput.removeAttribute("aria-invalid");
  });

  get("clear-marks").addEventListener("click", () => {
    const before = structuredClone(state);
    replaceState({ ...state, marks: startingMarks(state.card) });
    say("Marks cleared.", () => replaceState(before));
    buttons[active].focus();
  });

  undoButton.addEventListener("click", () => {
    undo?.();
    buttons[active].focus({ preventScroll: true });
  });

  // --- Sharing and saving an image ---

  get("share-link").addEventListener("click", async () => {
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
  download.addEventListener("click", async () => {
    warn("");
    download.setAttribute("aria-disabled", "true");
    try {
      const { cardImage } = await import("./image");
      const url = URL.createObjectURL(await cardImage(state));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = imageName(state.card.title);
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      say("Image ready. Look in your downloads.");
    } catch {
      warn("The image couldn't be made. Try again, or take a screenshot of the card.");
    } finally {
      download.removeAttribute("aria-disabled");
    }
  });

  // --- Moving between cards ---

  function open(next: string, nextState: BingoState): void {
    shared = null;
    id = next;
    state = nextState;
    setUnsaved(false);
    // There is nothing to mark on a blank card.
    if (isBlank(state)) mode = "edit";
    active = 0;
    includeMarks.checked = false;
    draw();
  }

  function openCurrent(): void {
    const current = storage.current();
    if (current) open(current.id, current.state);
    else open(newId(), blankState());
  }

  picker.addEventListener("change", () => {
    say("");
    warn("");
    const chosen = picker.value;
    if (!isKept()) {
      drawPicker();
      warn("This browser can't save this card, so switching would lose it. Copy a share link first, then reload the page.");
      return;
    }
    const card = storage.load(chosen);
    if (!card) {
      drawPicker();
      return;
    }
    storage.use(card.id);
    open(card.id, card.state);
  });

  get("new").addEventListener("click", () => {
    say("");
    warn("");
    if (!isKept()) {
      warn("This browser can't save cards, so a new one would replace this card. Copy a share link first, then reload the page.");
      return;
    }
    mode = "edit";
    open(newId(), blankState());
    titleInput.focus();
  });

  get("delete").addEventListener("click", () => {
    const removed = { id, state, mode, blank: hasNothingToLose() };
    storage.remove(id);
    warn("");
    openCurrent();
    if (!removed.blank) {
      say(`Deleted “${removed.state.card.title || "Untitled card"}”.`, () => {
        mode = removed.mode;
        open(removed.id, removed.state);
        changed();
      });
    }
    (mode === "edit" ? titleInput : buttons[active]).focus({ preventScroll: true });
  });

  get("copy-card").addEventListener("click", () => {
    const copy = structuredClone(state);
    // The shared card stays one step back in history, with its own marks.
    history.pushState(null, "", home);
    mode = "edit";
    open(newId(), copy);
    changed();
    say("This copy is yours. The shared card hasn't changed.");
    titleInput.focus();
  });

  registerTool(prefillTool((card) => {
    const next = { card, marks: startingMarks(card) };
    const nextId = newId();
    const nothingToLose = hasNothingToLose();
    if (!isKept()) {
      throw new BingoError("Nothing was changed. This browser can't save cards, so a new one would replace the card on screen.");
    }
    const saved = storage.save(nextId, next);
    if (!saved && !nothingToLose) {
      storage.remove(nextId);
      throw new BingoError("Nothing was changed. This browser has no room to save another card.");
    }
    if (shared !== null) history.pushState(null, "", home);
    mode = "edit";
    warn(saved ? "" : "This browser isn't saving your card. Copy a share link before you leave.");
    open(nextId, next);
    setUnsaved(!saved);
    say("An assistant filled in this card. Nothing has been shared.");
    return saved;
  })).then((remove) => {
    // A page kept for the back button comes back with its tool still registered.
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) remove?.();
    });
  }).catch(() => {
    // The browser refused the tool. Everything on the page still works by hand.
  });

  window.addEventListener("storage", (event) => {
    // Another tab saved. Follow it, unless this tab has something it couldn't store.
    if (unsaved) return;
    if (shared) {
      const marks = storage.isSharedKey(event.key) ? storage.sharedMarks(shared) : null;
      if (!marks || marks.every((marked, index) => marked === state.marks[index])) return;
      state.marks = marks;
    } else {
      const card = storage.isCardKey(event.key, id) ? storage.load(id) : null;
      if (!card) return;
      state = card.state;
    }
    if (undo) say("");
    draw();
  });

  // --- Start ---

  get<HTMLAnchorElement>("home").href = home;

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
      // Replaced, not pushed: a new entry each time would trap the Back button here.
      history.replaceState(null, "", home);
      warn("This browser can't save your card, so opening the shared one here would lose it. Open that link in a new tab.");
      return;
    }
    setUnsaved(false);
    shared = location.hash;
    state = { card: card.card, marks: storage.sharedMarks(shared) ?? card.marks };
    mode = "mark";
    active = 0;
    includeMarks.checked = false;
    draw();
  }

  window.addEventListener("popstate", route);
  route();
  root.setAttribute("data-ready", "");
  fitAll();
  let width = buttons[0].clientWidth;
  new ResizeObserver(() => {
    if (buttons[0].clientWidth === width) return;
    width = buttons[0].clientWidth;
    fitAll();
  }).observe(grid);
  // Other weights and scripts arrive after the first measurement.
  void document.fonts.ready.then(fitAll);
  document.fonts.addEventListener("loadingdone", fitAll);
}

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
