"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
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

const focus = "forced-colors:focus-visible:outline forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2";

function ContactForm({ locale }: { locale: Locale }) {
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error" | "limited">("idle");
  const it = locale === "it";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === "sending" || status === "sent") return;
    const form = event.currentTarget;
    setStatus("sending");
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      if (!response.ok) {
        setStatus(response.status === 429 ? "limited" : "error");
        return;
      }
      form.reset();
      setStatus("sent");
    } catch {
      setStatus("error");
    }
  }

  const field = `${focus} w-full rounded-lg border border-[var(--surface-border)] bg-[var(--page-bg)] px-3 py-2 text-base`;
  return (
    <form aria-label={it ? "Contattami" : "Get in touch"} onSubmit={submit}
      className="mt-4 grid w-full max-w-lg gap-3 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-bg)] p-4">
      {status !== "sent" && <>
        <label className="grid gap-1 text-sm font-medium">
          {it ? "La tua email" : "Your email"}
          <input className={field} name="email" type="email" autoComplete="email" maxLength={254} required />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          {it ? "Messaggio" : "Message"}
          <textarea className={field} name="message" rows={4} maxLength={4000} required />
        </label>
        <button type="submit" disabled={status === "sending"}
          className={`${focus} w-fit rounded-xl bg-[hsl(var(--accent))] px-4 py-2 font-medium text-white hover:opacity-90 disabled:opacity-60`}>
          {status === "sending" ? (it ? "Invio in corso…" : "Sending…") : (it ? "Invia" : "Send")}
        </button>
      </>}
      <p role="status" className="text-sm empty:hidden">
        {status === "sent" && (it ? "Grazie, messaggio inviato." : "Thanks, your message was sent.")}
        {status === "limited" && (it ? "Attendi un minuto e riprova." : "Wait a minute and try again.")}
        {status === "error" && (it ? "Invio non riuscito. Riprova tra poco." : "Your message could not be sent. Try again shortly.")}
      </p>
    </form>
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
            aria-controls="home-contact"
            onClick={() => setContactOpen(open => !open)}
            className={`${focus} rounded-xl border px-4 py-2 font-medium border-black/15 hover:border-accent dark:border-white/15`}
          >
            {content.contactAction}
          </button>
        </div>
        <div id="home-contact" hidden={!contactOpen}><ContactForm locale={locale} /></div>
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
