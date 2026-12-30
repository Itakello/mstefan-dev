"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Menu, Moon, Sun, X } from "lucide-react";
import { applyLanguageChange } from "./languageTransition";
import { LanguageSelector } from "@/components/LanguageSelector";
import { getCopy, publicPagePaths, type PublicPage } from "@/lib/i18n/copy";
import type { Locale } from "@/lib/i18n/config";
import { localizedPath } from "@/lib/i18n/routing";
import clsx from "clsx";

const iconTransition = "grid size-4 place-items-center [&>svg]:col-start-1 [&>svg]:row-start-1 [&>svg]:size-4 motion-safe:[&>svg]:transition-[transform,opacity]";
const pages: PublicPage[] = ["home", "about", "activity"];

let pageDark: boolean | undefined;

export function Header({ locale }: { locale: Locale }) {
  const pathname = usePathname();
  const copy = getCopy(locale);
  const [isDark, setIsDark] = useState<boolean>(false);
  const [turns, setTurns] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function closeOnOutsideClick(event: PointerEvent) {
      if (!headerRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    const desktop = window.matchMedia("(min-width: 768px)");
    const close = () => setMenuOpen(false);
    desktop.addEventListener("change", close);
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => {
      desktop.removeEventListener("change", close);
      document.removeEventListener("pointerdown", closeOnOutsideClick);
    };
  }, [menuOpen]);

  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    pageDark ??= document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", pageDark);
    setIsDark(pageDark);
    setReady(true);
    function cancel(event: AnimationEvent) {
      if (event.animationName === "flag-reveal" && header) delete header.dataset.translating;
    }
    header.addEventListener("animationcancel", cancel);
    queueMicrotask(() => {
      if (!header.isConnected) return;
      const change = applyLanguageChange(header);
      setMenuOpen(change?.menuOpen ?? false);
    });
    return () => header.removeEventListener("animationcancel", cancel);
  }, [pathname]);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
    function update(event?: Event) {
      const target = event?.target;
      if (target instanceof Element && !target.matches(".journey-layout > nav, #journey-detail")) return;
      const offset = target instanceof Element ? target.scrollTop : window.scrollY;
      header?.style.setProperty("--header-scroll", String(Math.max(0, offset)));
    }
    function sync() {
      if (motion.matches) {
        update();
        window.addEventListener("scroll", update, { capture: true, passive: true });
      } else {
        window.removeEventListener("scroll", update, true);
        header?.style.removeProperty("--header-scroll");
      }
    }
    sync();
    motion.addEventListener("change", sync);
    return () => {
      motion.removeEventListener("change", sync);
      window.removeEventListener("scroll", update, true);
    };
  }, [pathname]);

  function toggleTheme(event: React.MouseEvent<HTMLButtonElement>) {
    if (document.startViewTransition && matchMedia("(prefers-reduced-motion: no-preference) and (forced-colors: none)").matches) {
      const button = event.currentTarget.getBoundingClientRect();
      const x = button.left + button.width / 2;
      const y = button.top + button.height / 2;
      const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      const style = document.documentElement.style;
      style.setProperty("--theme-origin", `${x}px ${y}px`);
      style.setProperty("--theme-radius", `${radius}px`);
      document.startViewTransition(() => flushSync(applyThemeChange));
    } else {
      applyThemeChange();
    }
  }

  function applyThemeChange() {
    const nextDark = !document.documentElement.classList.contains("dark");
    pageDark = nextDark;
    setIsDark(nextDark);
    document.documentElement.classList.toggle("dark", nextDark);
    document.querySelector('link[rel="icon"]')?.setAttribute("href", nextDark ? "/icon.png" : "/icon-light.png");
    try {
      localStorage.setItem("theme", nextDark ? "dark" : "light");
    } catch {}
  }
  const links = pages.map((page) => ({ href: localizedPath(locale, publicPagePaths[page]), label: page === "about" ? (locale === "it" ? "Percorso" : "Journey") : copy.nav[page] }));

  return (
    <header ref={headerRef} onAnimationEnd={event => {
      if (event.animationName !== "flag-reveal") return;
      // Keep the final opacity until the mobile menu is hidden.
      if (menuOpen) flushSync(() => setMenuOpen(false));
      delete event.currentTarget.dataset.translating;
    }} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
    }} onKeyDown={(event) => {
      if (event.key === "Escape" && menuOpen) {
        event.preventDefault();
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    }} className="site-header relative flex items-center justify-between sm:pt-8 sm:h-[76px]">
      <Link href={localizedPath(locale, "/")} aria-label={copy.header.homeLabel} onClick={() => setMenuOpen(false)} className="min-w-0 font-semibold tracking-tight no-underline max-sm:text-sm max-sm:leading-tight max-[365px]:max-w-20 sm:truncate">
        Massimo Stefan
      </Link>
      <button
        type="button"
        aria-label={copy.header.spinLogo}
        className="header-logo grid size-11 place-items-center rounded-full active:opacity-70"
        onClick={() => {
          setMenuOpen(false);
          setTurns(count => count + 1);
        }}
      >
        <span className="grid size-full place-items-center motion-safe:transition-transform motion-safe:duration-700 motion-safe:ease-out motion-reduce:!transform-none" style={{ transform: `rotate(${turns}turn)` }}>
          <Image src="/icon-light.png" alt="" width={44} height={44} className="header-logo-image size-11 shrink-0 dark:hidden" priority unoptimized />
          <Image src="/icon.png" alt="" width={44} height={44} className="header-logo-image hidden size-11 shrink-0 dark:block" priority unoptimized />
          <span aria-hidden="true" className="header-mark-forced hidden size-11 shrink-0" />
        </span>
      </button>
      <button
        type="button"
        ref={menuButtonRef}
        disabled={!ready}
        aria-label={menuOpen ? copy.header.closeNavigation : copy.header.openNavigation}
        aria-expanded={menuOpen}
        aria-controls="site-navigation"
        onClick={() => setMenuOpen(open => !open)}
        className="grid size-11 place-items-center md:hidden"
      >
        <span aria-hidden="true" className={clsx(iconTransition, "motion-safe:[&>svg]:duration-150")}>
          <Menu className={menuOpen ? "rotate-90 scale-50 opacity-0" : ""} />
          <X className={menuOpen ? "" : "-rotate-90 scale-50 opacity-0"} />
        </span>
      </button>
      <nav
        id="site-navigation"
        aria-label={menuOpen ? copy.header.navigationPreferences : copy.header.primaryNavigation}
        className={clsx(
          "text-sm md:flex md:items-center md:gap-4 lg:gap-6",
          menuOpen ? "absolute right-0 top-full z-20 grid min-w-44 gap-1 rounded-xl border border-black/10 bg-[var(--page-bg)] p-2 shadow-soft max-sm:right-6 dark:border-white/10 dark:shadow-softDark" : "hidden",
        )}
      >
        {links.map(link => (
          <Link
            key={link.href}
            href={link.href}
            onClick={() => setMenuOpen(false)}
            className={clsx(
              "no-underline transition-colors max-md:rounded-md max-md:px-3 max-md:py-2 max-md:hover:bg-black/5 dark:max-md:hover:bg-white/10 md:hover:text-[var(--nav-accent)]",
              pathname === link.href && "text-[var(--nav-accent)]",
            )}
          >
            {link.label}
          </Link>
        ))}
        <div className="grid gap-1 border-black/10 max-md:mt-1 max-md:border-t max-md:pt-2 md:flex dark:border-white/10">
          <LanguageSelector locale={locale} compactOnDesktop disabled={!ready} />
          <button
            type="button"
            aria-label={copy.header.themeToggle}
            aria-pressed={isDark}
            onClick={toggleTheme}
            className="flex items-center gap-2 rounded-md px-3 py-2 text-left transition-colors hover:bg-black/5 max-md:mt-1 max-md:border-t max-md:border-black/10 md:size-9 md:justify-center md:p-0 dark:hover:bg-white/10 dark:max-md:border-white/10"
          >
            <span aria-hidden="true" className={clsx(iconTransition, "motion-safe:[&>svg]:duration-300")}>
              <Moon className="rotate-90 scale-50 opacity-0 dark:rotate-0 dark:scale-100 dark:opacity-100" />
              <Sun className="dark:-rotate-90 dark:scale-50 dark:opacity-0" />
            </span>
            <span className="md:hidden">{isDark ? copy.header.lightMode : copy.header.darkMode}</span>
          </button>
        </div>
      </nav>
    </header>
  );
}
