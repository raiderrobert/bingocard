/** Plain, single-line text typed straight onto the page, with a length limit. */
import { clampText, cleanText, fieldText, isTooLong } from "./card";

export interface EditableOptions {
  limit: number;
  /** Called with the clean text after every change. */
  changed(text: string): void;
  /** Called when text had to be left out to stay inside the limit. */
  cut(): void;
  enter(backwards: boolean): void;
  escape(): void;
}

const length = (text: string) => Array.from(text).length;

/** Lets an element be edited, or stops it. Browsers without plain-text editing get the ordinary kind. */
export function setEditable(element: HTMLElement, editable: boolean): void {
  if (!editable) {
    element.removeAttribute("contenteditable");
    return;
  }
  try {
    element.contentEditable = "plaintext-only";
  } catch {
    element.contentEditable = "true";
  }
}

function selectionIn(element: HTMLElement): Range | null {
  const selection = getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  return element.contains(range.startContainer) && element.contains(range.endContainer) ? range : null;
}

function caretOffset(element: HTMLElement): number | null {
  const selected = selectionIn(element);
  if (!selected) return null;
  const before = document.createRange();
  before.selectNodeContents(element);
  before.setEnd(selected.endContainer, selected.endOffset);
  return before.toString().length;
}

function placeCaret(element: HTMLElement, offset: number): void {
  const node = element.firstChild;
  const range = document.createRange();
  if (node instanceof Text) range.setStart(node, Math.min(offset, node.length));
  else range.setStart(element, 0);
  getSelection()?.removeAllRanges();
  getSelection()?.addRange(range);
}

/**
 * Shows text in an element. Text being typed is left alone while it still says the same thing,
 * and otherwise the caret stays where it was.
 */
export function showText(element: HTMLElement, text: string, limit: number): void {
  const focused = document.activeElement === element;
  const current = element.textContent ?? "";
  if (current === text || (focused && fieldText(current, limit) === text)) return;
  const offset = focused ? caretOffset(element) : null;
  element.textContent = text;
  if (offset !== null) placeCaret(element, offset);
}

/** Focuses an editable element with the caret at a point on screen, or at the end. */
export function focusText(element: HTMLElement, point: { x: number; y: number } | null = null): void {
  element.focus();
  placeCaret(element, element.textContent?.length ?? 0);
  if (!point) return;
  const at = document.caretPositionFromPoint?.(point.x, point.y);
  const node = at?.offsetNode ?? null;
  if (node && node === element.firstChild) placeCaret(element, at!.offset);
}

/** Adds the typing rules to an element. They apply whenever it is editable. */
export function makePlainText(element: HTMLElement, options: EditableOptions): void {
  const { limit, changed, cut, enter, escape } = options;
  /** Text was left out of the insertion whose input event is on its way. */
  let shortened = false;

  /** Goes through the browser's own editing, so its undo keeps working. */
  const insert = (source: string) => {
    const selected = selectionIn(element);
    if (!selected) return;
    const room = limit - (length(element.textContent ?? "") - length(selected.toString()));
    const text = source.replace(/[\r\n]+$/, "");
    const clean = cleanText(text);
    const spaced = `${/^[ \u00a0]/.test(text) ? " " : ""}${clean}${clean && /[ \u00a0]$/.test(text) ? " " : ""}`;
    const fits = clampText(spaced, Math.max(0, room));
    shortened = length(fits.trim()) < length(clean);
    if (fits) document.execCommand("insertText", false, fits);
    else if (shortened) {
      shortened = false;
      cut();
    }
  };

  element.addEventListener("beforeinput", (event) => {
    if (event.inputType === "insertParagraph" || event.inputType === "insertLineBreak") {
      event.preventDefault();
      enter(false);
      return;
    }
    if (event.inputType.startsWith("format")) event.preventDefault();
    if (event.isComposing || event.inputType !== "insertText" || event.data === null) return;
    const used = length(element.textContent ?? "") - length(selectionIn(element)?.toString() ?? "");
    if (used + length(event.data) <= limit && !/[\r\n]/.test(event.data)) return;
    event.preventDefault();
    insert(event.data);
  });

  element.addEventListener("paste", (event) => {
    event.preventDefault();
    insert(event.clipboardData?.getData("text/plain") ?? "");
  });
  element.addEventListener("drop", (event) => {
    event.preventDefault();
    insert(event.dataTransfer?.getData("text/plain") ?? "");
  });
  element.addEventListener("dragstart", (event) => event.preventDefault());

  const read = (event: Event) => {
    const text = element.textContent ?? "";
    const long = isTooLong(text, limit);
    if (long && !(event as InputEvent).isComposing) {
      const offset = caretOffset(element) ?? text.length;
      element.textContent = clampText(cleanText(text), limit);
      placeCaret(element, offset);
    }
    changed(fieldText(text, limit));
    if (long || shortened) cut();
    shortened = false;
  };
  element.addEventListener("input", read);
  element.addEventListener("compositionend", read);

  element.addEventListener("keydown", (event) => {
    if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Enter") enter(event.shiftKey);
    else escape();
  });
}
