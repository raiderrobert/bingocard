/** Dragging with a mouse, pen or finger. Knows nothing about cards. */

export interface DragOptions<Item> {
  /** What a press here would pick up, or null to leave the press alone. */
  source(pressed: Element): { element: HTMLElement; item: Item } | null;
  /** The place a drop here would land, or null. */
  target(under: Element, item: Item): HTMLElement | null;
  lifted(): void;
  dropped(item: Item, target: HTMLElement): void;
}

/** A mouse or pen lifts after moving this far. A finger that moves this far first is scrolling. */
const SLOP = 7;
const PRESS = 220;
/** The page scrolls while the pointer is this close to the top or bottom. */
const EDGE = 72;
const FASTEST = 14;

interface Press<Item> {
  id: number;
  touch: boolean;
  element: HTMLElement;
  item: Item;
  start: { x: number; y: number };
  now: { x: number; y: number };
  timer: number;
  ghost: HTMLElement | null;
  grip: { x: number; y: number };
  moved: boolean;
  over: HTMLElement | null;
}

/** Adds dragging inside `root`, and returns a function that cancels any drag under way. */
export function enableDragging<Item>(root: HTMLElement, options: DragOptions<Item>): () => void {
  let press: Press<Item> | null = null;
  /** Until when the click a browser sends after a drag should be ignored. */
  let quiet = 0;

  function lift(): void {
    if (!press) return;
    const box = press.element.getBoundingClientRect();
    const ghost = press.element.cloneNode(true) as HTMLElement;
    for (const name of ["id", "role", "tabindex", "aria-current", "data-square"]) ghost.removeAttribute(name);
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    ghost.classList.add("bingo-ghost");
    ghost.style.width = `${box.width}px`;
    ghost.style.height = `${box.height}px`;
    press.grip = { x: press.start.x - box.left, y: press.start.y - box.top };
    press.ghost = ghost;
    press.element.toggleAttribute("data-lifted", true);
    root.toggleAttribute("data-dragging", true);
    root.append(ghost);
    try {
      root.setPointerCapture(press.id);
    } catch {
      cancel();
      return;
    }
    options.lifted();
    follow();
    requestAnimationFrame(scroll);
  }

  function follow(): void {
    if (!press?.ghost) return;
    const { ghost, now, grip, item } = press;
    ghost.style.left = `${now.x - grip.x}px`;
    ghost.style.top = `${now.y - grip.y}px`;
    const under = document.elementFromPoint(now.x, now.y);
    const over = under && root.contains(under) ? options.target(under, item) : null;
    if (over === press.over) return;
    press.over?.removeAttribute("data-over");
    over?.toggleAttribute("data-over", true);
    press.over = over;
  }

  function scroll(): void {
    if (!press?.ghost) return;
    const { y } = press.now;
    const past = y < EDGE ? y - EDGE : Math.max(0, y - (innerHeight - EDGE));
    if (past && press.moved) {
      scrollBy({ top: Math.max(-1, Math.min(1, past / EDGE)) * FASTEST, behavior: "instant" });
      follow();
    }
    requestAnimationFrame(scroll);
  }

  function cancel(): void {
    if (!press) return;
    const { id, timer, ghost, element, over } = press;
    press = null;
    clearTimeout(timer);
    if (!ghost) return;
    ghost.remove();
    element.removeAttribute("data-lifted");
    over?.removeAttribute("data-over");
    root.removeAttribute("data-dragging");
    if (root.hasPointerCapture(id)) root.releasePointerCapture(id);
  }

  root.addEventListener("pointerover", (event) => root.toggleAttribute("data-pen", event.pointerType === "pen"));

  root.addEventListener("pointerdown", (event) => {
    quiet = 0;
    if (!event.isPrimary || event.button !== 0) return;
    cancel();
    const found = event.target instanceof Element ? options.source(event.target) : null;
    if (!found) return;
    const touch = event.pointerType === "touch";
    const point = { x: event.clientX, y: event.clientY };
    press = {
      ...found, id: event.pointerId, touch, start: point, now: point, grip: { x: 0, y: 0 }, ghost: null, moved: false, over: null,
      timer: touch ? window.setTimeout(lift, PRESS) : 0,
    };
  });

  document.addEventListener("pointermove", (event) => {
    if (event.pointerId !== press?.id) return;
    if (!press.touch && event.buttons === 0) {
      cancel();
      return;
    }
    press.now = { x: event.clientX, y: event.clientY };
    if (Math.hypot(press.now.x - press.start.x, press.now.y - press.start.y) > SLOP) {
      if (!press.ghost && press.touch) {
        cancel();
        return;
      }
      press.moved = true;
      if (!press.ghost) lift();
    }
    follow();
  });

  document.addEventListener("pointerup", (event) => {
    if (event.pointerId !== press?.id) return;
    press.now = { x: event.clientX, y: event.clientY };
    follow();
    const { ghost, moved, over, item } = press;
    cancel();
    if (!ghost || !moved) return;
    quiet = performance.now() + 400;
    if (over) options.dropped(item, over);
  });
  document.addEventListener("pointercancel", (event) => {
    if (event.pointerId === press?.id) cancel();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !press?.ghost) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }, { capture: true });
  window.addEventListener("blur", cancel);

  document.addEventListener("click", (event) => {
    if (event.detail === 0 || performance.now() > quiet) return;
    quiet = 0;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true });

  /** Held back only once something is lifted, so a finger can still scroll the page. */
  root.addEventListener("touchmove", (event) => {
    if (press?.ghost && event.cancelable) event.preventDefault();
  }, { passive: false });
  root.addEventListener("contextmenu", (event) => {
    if (press?.touch) event.preventDefault();
  });
  root.addEventListener("dragstart", (event) => event.preventDefault());

  return cancel;
}
