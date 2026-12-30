const panels = [".journey-layout > nav", "#journey-detail"];
function movingParts() {
  const parts = matchMedia("(min-width: 768px)").matches
    ? Array.from(document.querySelectorAll<HTMLElement>("#site-navigation > a"))
    : [];
  if (document.querySelector(".home-layout")) {
    parts.push(...document.querySelectorAll<HTMLElement>(
      ".home-layout > header > p, .home-layout > header > div:has(> button[aria-controls=home-contact]) > *, .home-layout > section",
    ));
  }
  parts.push(...document.querySelectorAll<HTMLElement>(
    "main details, main details > p, footer, [data-translation-anchor], [data-translation-card], [data-translation-card] > *",
  ));
  return parts;
}

function* pageText() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent?.closest("details:not([open])") && !parent.closest("summary")) continue;
    if (node.textContent?.trim() && parent && !parent.closest("script, style, svg, [hidden], [aria-hidden=true], .translation-outgoing")) {
      yield node;
    }
  }
}

function visibleText(node: Node) {
  const range = new Range();
  range.selectNodeContents(node);
  const rect = range.getBoundingClientRect();
  if (!rect.width || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) return;
  const parent = node.parentElement!;
  const style = getComputedStyle(parent);
  if (style.visibility !== "visible" || style.clip !== "auto" || style.clipPath !== "none") return;
  let left = rect.left, top = rect.top, right = rect.right, bottom = rect.bottom;
  for (let ancestor: HTMLElement | null = parent; ancestor; ancestor = ancestor.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(ancestor);
    if (overflowX === "visible" && overflowY === "visible") continue;
    const bounds = ancestor.getBoundingClientRect();
    if (overflowX !== "visible") {
      left = Math.max(left, bounds.left + ancestor.clientLeft);
      right = Math.min(right, bounds.left + ancestor.clientLeft + ancestor.clientWidth);
    }
    if (overflowY !== "visible") {
      top = Math.max(top, bounds.top + ancestor.clientTop);
      bottom = Math.min(bottom, bounds.top + ancestor.clientTop + ancestor.clientHeight);
    }
    if (left >= right || top >= bottom) return;
  }
  const lines = range.getClientRects();
  const multiline = lines.length > 1;
  const leading = multiline ? (parseFloat(style.lineHeight) - lines[0].height) / 2 || 0 : 0;
  const textTop = rect.top - leading;
  const label = document.createElement("span");
  label.textContent = node.textContent;
  if (left > rect.left || right < rect.right || top > rect.top || bottom < rect.bottom) {
    label.style.clipPath = `inset(${top - textTop}px calc(100% - ${right - rect.left}px) calc(100% - ${bottom - textTop}px) ${left - rect.left}px)`;
  }
  if (parent.closest(".site-header")) label.className = "translation-header";
  Object.assign(label.style, {
    left: rect.left + "px", top: textTop + "px",
    color: style.color, fontFamily: style.fontFamily, fontSize: style.fontSize,
    fontWeight: style.fontWeight, fontStyle: style.fontStyle, fontVariantNumeric: style.fontVariantNumeric,
    letterSpacing: style.letterSpacing,
    textTransform: style.textTransform, whiteSpace: multiline ? style.whiteSpace : "nowrap",
    width: multiline ? Math.ceil(rect.width) + "px" : "auto",
    textIndent: multiline ? lines[0].left - rect.left + "px" : "0",
    lineHeight: multiline ? style.lineHeight : rect.height + "px",
  });
  return label;
}

function snapshot(path: string) {
  const nodes = Array.from(pageText());
  const parts = movingParts();
  const outgoing = document.createElement("div");
  outgoing.className = "translation-outgoing";
  outgoing.inert = true;
  outgoing.setAttribute("aria-hidden", "true");
  if (CSS.highlights && !matchMedia("(forced-colors: active), (prefers-reduced-motion: reduce)").matches) {
    for (const node of nodes) {
      const label = visibleText(node);
      if (!label) continue;
      const index = parts.findLastIndex(el => el.contains(node));
      if (index >= 0) label.dataset.translationPart = String(index);
      outgoing.append(label);
    }
  }
  return {
    path,
    outgoing,
    parts: parts.map(el => el.getBoundingClientRect()),
    width: innerWidth,
    height: innerHeight,
    text: new Set(nodes.map(node => node.textContent)),
    keyboard: document.activeElement?.matches("button[lang]:focus-visible"),
    top: window.scrollY,
    offsets: panels.map(selector => document.querySelector(selector)?.scrollTop),
    headerScroll: document.querySelector<HTMLElement>(".site-header")?.style.getPropertyValue("--header-scroll"),
    menuOpen: document.querySelector('[aria-controls="site-navigation"]')?.ariaExpanded === "true",
    detailsOpen: document.querySelector<HTMLDetailsElement>("main details")?.open,
  };
}

function syncLayout(before: ReturnType<typeof snapshot>) {
  if (!before.parts.length) return;
  const parts = movingParts();
  const positions = parts.map(el => el.getBoundingClientRect());
  const moved: HTMLElement[] = [];
  parts.forEach((el, index) => {
    const start = before.parts[index];
    const end = positions[index];
    if (!start) return;
    const parent = parts.findLastIndex(part => part !== el && part.contains(el));
    const parentStart = before.parts[parent];
    const parentEnd = positions[parent];
    const offsetX = start.x - end.x;
    const offsetY = start.y - end.y;
    const dx = offsetX - (parentStart ? parentStart.x - parentEnd.x : 0);
    const dy = offsetY - (parentStart ? parentStart.y - parentEnd.y : 0);
    for (const label of before.outgoing.querySelectorAll<HTMLElement>(`[data-translation-part="${index}"]`)) {
      label.style.translate = `calc(${-offsetX}px * (1 - var(--translation-remaining))) calc(${-offsetY}px * (1 - var(--translation-remaining)))`;
    }
    const resize = el.hasAttribute("data-translation-card") && start.height !== end.height;
    if (!dx && !dy && start.width === end.width && !resize) return;
    moved.push(el);
    if (resize) {
      const change = `calc(${start.height - end.height}px * var(--translation-remaining))`;
      el.style.height = `calc(${end.height}px + ${change})`;
      el.style.marginBottom = `calc(-1 * ${change})`;
    }
    el.style.translate = `calc(${dx}px * var(--translation-remaining)) calc(${dy}px * var(--translation-remaining))`;
    if (el.tagName === "BUTTON" && start.width !== end.width) {
      el.style.transformOrigin = "left center";
      el.style.scale = `calc(1 + ${start.width / end.width - 1} * var(--translation-remaining)) 1`;
    }
    const arrow = el.matches("a") && el.querySelector<HTMLElement>("[aria-hidden=true]");
    if (arrow) {
      arrow.style.display = "inline-block";
      arrow.style.translate = `calc(${start.width - end.width}px * var(--translation-remaining))`;
      moved.push(arrow);
    }
  });
  return () => {
    for (const control of moved) {
      control.style.removeProperty("display");
      control.style.removeProperty("height");
      control.style.removeProperty("margin-bottom");
      control.style.removeProperty("translate");
      control.style.removeProperty("scale");
      control.style.removeProperty("transform-origin");
    }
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
  const details = document.querySelector<HTMLDetailsElement>("main details");
  if (details && before.detailsOpen) details.open = true;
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

  if (before.width === innerWidth && before.height === innerHeight &&
      CSS.highlights && !matchMedia("(forced-colors: active)").matches) {
    const translated = new Highlight();
    const colors = new Map<HTMLElement, string>();
    const current = new Set<string | null>();
    for (const node of pageText()) {
      current.add(node.textContent);
      const parent = node.parentElement;
      if (!(parent instanceof HTMLElement) || before.text.has(node.textContent)) continue;
      colors.set(parent, getComputedStyle(parent).color);
      const range = new Range();
      range.selectNodeContents(node);
      translated.add(range);
    }
    colors.forEach((color, el) => el.style.setProperty("--translation-color", color));
    for (const label of Array.from(before.outgoing.children)) {
      if (current.has(label.textContent)) label.remove();
    }
    document.querySelector(".translation-outgoing")?.remove();
    document.body.append(before.outgoing);
    CSS.highlights.set("translation", translated);
    const resetLayout = syncLayout(before);
    const flag = header.querySelector(".language-flag svg:last-child")?.getAnimations()[0];
    const fade = document.documentElement.animate(
      [
        { "--translation-in": "0%", "--translation-out": "1", "--translation-remaining": "1" },
        { "--translation-in": "1%", "--translation-out": "0.01", "--translation-remaining": "0.5" },
        { "--translation-in": "100%", "--translation-out": "0", "--translation-remaining": "0" },
      ],
      { duration: flag?.effect?.getTiming().duration ?? 320, fill: "backwards", easing: "ease-in-out", id: "translation" },
    );
    const onResize = () => {
      fade.cancel();
      cleanup();
    };
    const cleanup = () => {
      window.removeEventListener("resize", onResize);
      fade.oncancel = fade.onfinish = null;
      resetLayout?.();
      before.outgoing.remove();
      colors.forEach((_, el) => el.style.removeProperty("--translation-color"));
      if (CSS.highlights.get("translation") === translated) CSS.highlights.delete("translation");
    };
    fade.oncancel = fade.onfinish = cleanup;
    window.addEventListener("resize", onResize);
  }
  return before;
}
