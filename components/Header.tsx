"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { LanguageSelector } from "@/components/LanguageSelector";
import { getCopy, publicPagePaths, type PublicPage } from "@/lib/i18n/copy";
import type { Locale } from "@/lib/i18n/config";
import { localizedPath } from "@/lib/i18n/routing";
import clsx from "clsx";

const pages: PublicPage[] = ["home", "about", "activity"];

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

  useEffect(() => {
    setIsDark(document.documentElement.classList.contains("dark"));
    setReady(true);
  }, []);

  useEffect(() => { setMenuOpen(false); }, [pathname]);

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

  function toggleTheme() {
    const nextDark = !document.documentElement.classList.contains("dark");
    setIsDark(nextDark);
    document.documentElement.classList.toggle("dark", nextDark);
    document.querySelector('link[rel="icon"]')?.setAttribute("href", nextDark ? "/icon.png" : "/icon-light.png");
    try {
      localStorage.setItem("theme", nextDark ? "dark" : "light");
    } catch {}
  }
  const links = pages.map((page) => ({ href: localizedPath(locale, publicPagePaths[page]), label: page === "about" ? (locale === "it" ? "Percorso" : "Journey") : copy.nav[page] }));

  return (
    <header ref={headerRef} onBlur={(event) => {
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
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M4 12h16" className={clsx("origin-center motion-safe:transition-transform", menuOpen ? "rotate-45" : "-translate-y-[6px]")} />
          <path d="M4 12h16" className={clsx("motion-safe:transition-opacity", menuOpen && "opacity-0")} />
          <path d="M4 12h16" className={clsx("origin-center motion-safe:transition-transform", menuOpen ? "-rotate-45" : "translate-y-[6px]")} />
        </svg>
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
          <LanguageSelector locale={locale} compactOnDesktop />
          <button
            type="button"
            aria-label={copy.header.themeToggle}
            aria-pressed={isDark}
            onClick={toggleTheme}
            className="flex items-center gap-2 rounded-md px-3 py-2 text-left transition-colors hover:bg-black/5 max-md:mt-1 max-md:border-t max-md:border-black/10 md:size-9 md:justify-center md:p-0 dark:hover:bg-white/10 dark:max-md:border-white/10"
          >
            <span aria-hidden="true" className="grid size-4 place-items-center [&>svg]:col-start-1 [&>svg]:row-start-1 [&>svg]:size-4 motion-safe:[&>svg]:transition-[transform,opacity] motion-safe:[&>svg]:duration-300">
              <Moon className={isDark ? "rotate-90 scale-50 opacity-0" : ""} />
              <Sun className={isDark ? "" : "-rotate-90 scale-50 opacity-0"} />
            </span>
            <span className="md:hidden">{isDark ? copy.header.lightMode : copy.header.darkMode}</span>
          </button>
        </div>
      </nav>
    </header>
  );
}
