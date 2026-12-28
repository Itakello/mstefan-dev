const panels = [".journey-layout > nav", "#journey-detail"];

function* pageText() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (node.textContent?.trim() && parent && !parent.closest("script, style, svg, [hidden], [aria-hidden=true]")) {
      yield node;
    }
  }
}

function snapshot(path: string) {
  return {
    path,
    text: new Set(Array.from(pageText(), node => node.textContent)),
    keyboard: document.activeElement?.matches("button[lang]:focus-visible"),
    dark: document.documentElement.classList.contains("dark"),
    top: window.scrollY,
    offsets: panels.map(selector => document.querySelector(selector)?.scrollTop),
    headerScroll: document.querySelector<HTMLElement>(".site-header")?.style.getPropertyValue("--header-scroll"),
    menuOpen: document.querySelector('[aria-controls="site-navigation"]')?.ariaExpanded === "true",
  };
}

let pending: ReturnType<typeof snapshot> | undefined;

export function prepareLanguageChange(path: string) {
  pending = snapshot(path);
}

export function applyLanguageChange(header: HTMLElement) {
  const before = pending;
  pending = undefined;
  if (!before || before.path !== location.pathname) return;

  const animate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (animate) header.dataset.translating = "";
  document.documentElement.classList.toggle("dark", before.dark);
  panels.forEach((selector, index) => {
    const panel = document.querySelector(selector);
    if (panel) panel.scrollTop = before.offsets[index] ?? 0;
  });
  window.scrollTo({ top: before.top, behavior: "instant" });
  if (before.headerScroll) header.style.setProperty("--header-scroll", before.headerScroll);
  if (before.keyboard) {
    const target = before.menuOpen ? '[aria-controls="site-navigation"]' : "button[lang]";
    header.querySelector<HTMLButtonElement>(target)?.focus({ preventScroll: true });
  }
  if (!animate) return;

  // The locale layout remounts the story and timeline. Skip their entrance effects.
  for (const animation of document.querySelector("main")?.getAnimations({ subtree: true }) ?? []) {
    if (animation instanceof CSSAnimation && animation.effect?.getTiming().iterations === 1) animation.finish();
  }

  if (CSS.highlights && !matchMedia("(forced-colors: active)").matches) {
    const translated = new Highlight();
    const colors = new Map<HTMLElement, string>();
    for (const node of pageText()) {
      const parent = node.parentElement;
      if (!(parent instanceof HTMLElement) || before.text.has(node.textContent)) continue;
      colors.set(parent, getComputedStyle(parent).color);
      const range = new Range();
      range.selectNodeContents(node);
      translated.add(range);
    }
    colors.forEach((color, el) => el.style.setProperty("--translation-color", color));
    CSS.highlights.set("translation", translated);
    const fade = document.documentElement.animate(
      [{ "--translation-opacity": "0%" }, { "--translation-opacity": "100%" }],
      { duration: 180, easing: "ease-out", id: "translation" },
    );
    fade.onfinish = () => {
      colors.forEach((_, el) => el.style.removeProperty("--translation-color"));
      if (CSS.highlights.get("translation") === translated) CSS.highlights.delete("translation");
    };
  }
  return before;
}
