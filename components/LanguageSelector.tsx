"use client";

import { Check } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { getCopy, type PublicPath } from "@/lib/i18n/copy";
import { supportedLocales, type Locale } from "@/lib/i18n/config";
import { getLanguageMenuFocusIndex } from "@/lib/i18n/languageMenu";
import { getExplicitLocale, getPublicPathname, localizedPath } from "@/lib/i18n/routing";

function Flag({ locale }: { locale: Locale }) {
  if (locale === "it") {
    return (
      <svg viewBox="0 0 12 9" aria-hidden="true" className="h-[15px] w-5 shrink-0 rounded-[1px] shadow-sm">
        <path fill="#009246" d="M0 0h4v9H0z" />
        <path fill="#fff" d="M4 0h4v9H4z" />
        <path fill="#ce2b37" d="M8 0h4v9H8z" />
      </svg>
    );
  }

  if (locale === "en") return (
    <svg viewBox="0 0 12 9" aria-hidden="true" className="h-[15px] w-5 shrink-0 rounded-[1px] shadow-sm">
      <path fill="#012169" d="M0 0h12v9H0z" />
      <path fill="#fff" d="M0 0h1.8l10.2 7.65V9H10.2L0 1.35zm12 0v1.35L1.8 9H0V7.65L10.2 0z" />
      <path fill="#c8102e" d="M0 0h1.05L12 8.2V9h-1.05L0 .8zm12 0v.8L1.05 9H0v-.8L10.95 0z" />
      <path fill="#fff" d="M4.2 0h3.6v2.7H12v3.6H7.8V9H4.2V6.3H0V2.7h4.2z" />
      <path fill="#c8102e" d="M4.95 0h2.1v3.45H12v2.1H7.05V9h-2.1V5.55H0v-2.1h4.95z" />
    </svg>
  );

  return null;
}

const optionClass = "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-black/5 dark:hover:bg-white/10 forced-colors:focus-visible:outline forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2";

export function LanguageSelector({ locale, compactOnDesktop = false }: { locale: Locale; compactOnDesktop?: boolean }) {
  const pathname = usePathname();
  const copy = getCopy(locale);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    function onPageSwap({ activation, viewTransition }: PageSwapEvent) {
      if (!viewTransition) return;
      const url = activation?.entry.url;
      const destination = url && getExplicitLocale(new URL(url).pathname);
      if (!destination || destination === locale) viewTransition.skipTransition();
    }
    window.addEventListener("pageswap", onPageSwap);
    return () => window.removeEventListener("pageswap", onPageSwap);
  }, [locale]);

  function selectLocale(nextLocale: Locale) {
    if (new URLSearchParams(window.location.search).get("preview") === "1" && window.parent !== window) {
      window.parent.postMessage({ type: "mstefan:preview-locale", locale: nextLocale }, window.location.origin);
      return;
    }
    const publicPath: PublicPath = getPublicPathname(pathname ?? "/") ?? "/";
    const query = window.location.search;
    document.cookie = `site-locale=${nextLocale}; Path=/; Max-Age=31536000; SameSite=Lax`;
    window.location.assign(`${localizedPath(nextLocale, publicPath)}${query}`);
  }

  const otherLocales = supportedLocales.filter((optionLocale) => optionLocale !== locale);
  if (otherLocales.length === 0) return null;

  if (otherLocales.length === 1) {
    const [nextLocale] = otherLocales;
    return (
      <button type="button" lang={nextLocale} className={compactOnDesktop ? `${optionClass} md:size-9 md:justify-center md:p-0` : optionClass} onClick={() => selectLocale(nextLocale)}>
        <Flag locale={nextLocale} />
        <span className={compactOnDesktop ? "md:sr-only" : undefined}>{copy.language.names[nextLocale]}</span>
      </button>
    );
  }

  return (
    <div role="menu" aria-label={copy.language.label} className="grid gap-1">
      {supportedLocales.map((optionLocale, index) => (
        <button
          key={optionLocale}
          ref={(element) => { itemRefs.current[index] = element; }}
          type="button"
          role="menuitemradio"
          aria-checked={locale === optionLocale}
          onClick={() => selectLocale(optionLocale)}
          onKeyDown={(event) => {
            const nextIndex = getLanguageMenuFocusIndex(index, event.key, supportedLocales.length);
            if (nextIndex === null) return;
            event.preventDefault();
            itemRefs.current[nextIndex]?.focus();
          }}
          className={optionClass}
        >
          <Flag locale={optionLocale} />
          <span className="flex-1" lang={optionLocale}>{copy.language.names[optionLocale]}</span>
          {locale === optionLocale && <Check className="size-4" aria-label={copy.language.selected} />}
        </button>
      ))}
    </div>
  );
}
