"use client";

import { IconLink } from "@/components/IconLink";
import { BrandIcon } from "@/components/BrandIcon";
import { BRAND_ICON_CLASS } from "@/lib/iconStyles";
import { localizedPath } from "@/lib/i18n/routing";
import { getCopy } from "@/lib/i18n/copy";
import type { Locale } from "@/lib/i18n/config";
import { Icon } from "@iconify/react";

export function Footer({ locale }: { locale: Locale }) {
  const copy = getCopy(locale);
  return (
    <footer className="py-10 text-xs text-black/60 dark:text-white/60 lg:pb-5 lg:pt-4">
      <div className="flex flex-col items-start gap-4 border-t border-black/10 pt-6 dark:border-white/10 min-[440px]:flex-row min-[440px]:items-center min-[440px]:justify-between min-[440px]:gap-2 md:items-center lg:pt-4">
        <p className="relative shrink-0 after:absolute after:-right-1 after:top-1/2 after:hidden after:h-5 after:w-px after:-translate-y-1/2 after:bg-black/10 dark:after:bg-white/10 min-[440px]:after:block md:flex-1 md:truncate">
          <span className="whitespace-nowrap">© {new Date().getFullYear()}.</span>{" "}
          <span className="block whitespace-nowrap md:inline">{copy.footer.rights}</span>
        </p>
        <div className="flex flex-nowrap gap-1 [&_a]:min-h-11 [&_a]:min-w-11 sm:gap-2 md:shrink-0">
          <IconLink
            href={`${localizedPath(locale, "/")}#home-contact`}
            label="Email"
            icon={<Icon icon="lucide:mail" className={BRAND_ICON_CLASS} aria-hidden />}
          />
          <IconLink
            href="https://github.com/Itakello"
            label="GitHub"
            icon={<BrandIcon brand="github" />}
          />
          <IconLink
            href="https://www.linkedin.com/in/itakello/"
            label="LinkedIn"
            icon={<BrandIcon brand="linkedin" />}
          />
          <IconLink
            href="https://x.com/itakello"
            label="X"
            icon={<BrandIcon brand="x" />}
          />
          <IconLink
            href="https://www.instagram.com/itakello/"
            label="Instagram"
            icon={<BrandIcon brand="instagram" />}
          />
        </div>
      </div>
    </footer>
  );
}
