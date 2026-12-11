"use client";

import Link from "next/link";
import { useState } from "react";
import { Copy, Mail } from "lucide-react";
import { useLivePreview } from "@payloadcms/live-preview-react";
import type { Locale } from "@/lib/i18n/config";
import { localizedPath } from "@/lib/i18n/routing";
import type { PageContent } from "@/lib/cms/types";

type Props = {
  content: PageContent<"home">;
  locale: Locale;
  current: React.ReactNode;
  selectedWork: React.ReactNode;
};

const email = "me@mstefan.dev";
const gmailCompose = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}`;
const focus = "forced-colors:focus-visible:outline forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2";

function ContactOptions({ locale }: { locale: Locale }) {
  const [feedback, setFeedback] = useState("");
  const it = locale === "it";
  async function copyEmail() {
    try {
      await navigator.clipboard.writeText(email);
      setFeedback(it ? "Indirizzo copiato" : "Email copied");
    } catch {
      setFeedback(it ? "Seleziona e copia l’indirizzo manualmente." : "Select and copy the address manually.");
    }
  }
  const action = `${focus} inline-flex items-center gap-2 rounded-lg border border-[var(--surface-border)] px-3 py-2 font-medium no-underline hover:border-accent`;
  return (
    <div className="mt-3 flex w-fit max-w-full flex-wrap items-center gap-2 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 text-sm">
      <span className="select-all px-1 font-mono">{email}</span>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={action} onClick={copyEmail}><Copy size={16} aria-hidden />{it ? "Copia" : "Copy"}</button>
        <a className={action} href={gmailCompose} target="_blank" rel="noopener noreferrer">Gmail</a>
        <a className={action} href={`mailto:${email}`}><Mail size={16} aria-hidden />{it ? "App email" : "Email app"}</a>
      </div>
      <span role="status" className="basis-full px-1 text-[var(--page-muted)] empty:hidden">{feedback}</span>
    </div>
  );
}

export function HomeContent({ content, locale, current, selectedWork }: Props) {
  const [contactOpen, setContactOpen] = useState(false);
  return (
    <section className="space-y-10">
      <header className="pt-4">
        <p className="text-sm text-black/60 dark:text-white/60">{content.eyebrow}</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">{content.title}</h1>
        <p className="mt-4 max-w-prose text-black/70 dark:text-white/70">{content.introduction}</p>
        <div className="mt-6 flex gap-3">
          <Link
            href={localizedPath(locale, "/projects")}
            className="rounded-xl bg-[hsl(var(--accent))] px-4 py-2 font-medium text-white no-underline hover:opacity-90"
          >
            {content.projectsAction}
          </Link>
          <button
            type="button"
            aria-expanded={contactOpen}
            onClick={() => setContactOpen(open => !open)}
            className={`${focus} rounded-xl border px-4 py-2 font-medium border-black/15 hover:border-accent dark:border-white/15`}
          >
            {content.contactAction}
          </button>
        </div>
        {contactOpen && <ContactOptions locale={locale} />}
      </header>

      {current}

      <section aria-labelledby="selected-work-heading">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 id="selected-work-heading" className="text-xl font-semibold">{content.selectedWork}</h2>
            <p className="mt-2 text-sm text-black/60 dark:text-white/60">{content.selectedWorkDescription}</p>
          </div>
          <Link href={localizedPath(locale, "/projects")} className="shrink-0 text-sm font-medium">
            {content.allProjects}
          </Link>
        </div>

        {selectedWork}
      </section>
    </section>
  );
}

export function HomeLivePreview(props: Props) {
  const { data } = useLivePreview<PageContent<"home">>({
    initialData: props.content,
    serverURL: typeof window === "undefined" ? "" : window.location.origin,
    depth: 0,
  });
  return <HomeContent {...props} content={data} />;
}
