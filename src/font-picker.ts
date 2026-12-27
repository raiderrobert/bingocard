/** A searchable list of fonts: a text box that filters, with the list below it. */
import { fontList, searchFonts, type CardFont } from "./fonts";

export interface FontPicker {
  /** Shows which font the card uses. Leaves a search under way alone. */
  show(name: string): void;
  close(): void;
}

/** `pick` gets a family name, or an empty string for the site's own font. `fail` runs when the list can't load. */
export function fontPicker(input: HTMLInputElement, box: HTMLElement, ownName: string, pick: (name: string) => void, fail: () => void): FontPicker {
  let fonts: CardFont[] = [];
  let names: string[] = [];
  let current = "";
  let at = 0;
  let open = false;

  const label = (name: string) => name || ownName;

  function highlight(next: number): void {
    box.children[at]?.setAttribute("aria-selected", "false");
    at = Math.max(0, Math.min(names.length - 1, next));
    const option = names.length ? box.children[at] : null;
    if (!option) {
      input.removeAttribute("aria-activedescendant");
      return;
    }
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    const [top, bottom] = [(option as HTMLElement).offsetTop, (option as HTMLElement).offsetTop + (option as HTMLElement).offsetHeight];
    if (top < box.scrollTop) box.scrollTop = top;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
  }

  function list(search: string): void {
    const own = !search.trim() || ownName.toLowerCase().includes(search.trim().toLowerCase());
    names = [...(own ? [""] : []), ...searchFonts(fonts, search).map((font) => font.name)];
    box.replaceChildren(...names.map((name, index) => {
      const option = document.createElement("div");
      option.id = `${box.id}-${index}`;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      option.dataset.name = name;
      option.toggleAttribute("data-current", name === current);
      option.textContent = label(name);
      return option;
    }));
    if (names.length === 0) {
      const none = document.createElement("div");
      none.setAttribute("role", "option");
      none.setAttribute("aria-disabled", "true");
      none.textContent = "No fonts match.";
      box.append(none);
    }
    highlight(search ? 0 : Math.max(0, names.indexOf(current)));
  }

  async function show(search: string): Promise<void> {
    if (!open) {
      open = true;
      box.hidden = false;
      input.setAttribute("aria-expanded", "true");
    }
    if (fonts.length === 0) {
      try {
        fonts = await fontList();
      } catch {
        close();
        fail();
        return;
      }
      if (!open) return;
      search = input.value === label(current) ? "" : input.value;
    }
    list(search);
  }

  function close(): void {
    open = false;
    box.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    input.value = label(current);
  }

  function choose(name: string): void {
    current = name;
    close();
    pick(name);
  }

  input.addEventListener("click", () => {
    if (open) return;
    input.select();
    void show("");
  });
  input.addEventListener("input", () => void show(input.value));
  input.addEventListener("blur", () => {
    if (open) close();
    else input.value = label(current);
  });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const page = Math.max(1, Math.floor(box.clientHeight / 40) - 1);
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      if (open) highlight(at + step);
      else {
        input.select();
        void show("");
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (open && names.length) choose(names[at]);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
      input.select();
    }
  });
  box.addEventListener("mousedown", (event) => event.preventDefault());
  box.addEventListener("click", (event) => {
    const option = (event.target as Element).closest<HTMLElement>("[data-name]");
    if (option) choose(option.dataset.name!);
  });

  return {
    show(name) {
      current = name;
      if (!open) input.value = label(name);
    },
    close: () => {
      if (open) close();
    },
  };
}
