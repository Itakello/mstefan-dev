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
    <div className="journey-layout home-layout">
      <header className="min-w-0">
        <div className="home-portrait">
          <img src="/portrait-2.webp" alt="" />
        </div>
        <p className="text-sm text-[var(--page-muted)]">
          <strong className="md:block md:text-[17px] md:font-semibold md:text-[var(--page-text)] max-md:font-normal">Massimo Stefan</strong>
          <span className="md:hidden"> · </span>{content.eyebrow}
        </p>
        <h1 className="mt-3 md:mt-5 whitespace-pre-line text-balance text-3xl font-bold tracking-tight sm:text-4xl">{content.title.replace(". ", ".\n")}</h1>
        <p className="clear-both mt-4 max-w-prose leading-relaxed text-black/70 dark:text-white/70">{content.introduction}</p>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <button
            type="button"
            aria-expanded={contactOpen}
            aria-controls="home-contact"
            onClick={() => setContactOpen(open => !open)}
            className={`${focus} rounded-xl bg-[hsl(var(--accent))] px-4 py-2.5 font-medium text-white hover:opacity-90`}
          >
            {content.contactAction}
          </button>
          <Link href={localizedPath(locale, "/about")} className="py-2 text-sm font-medium no-underline">
            {content.projectsAction} <span aria-hidden>↗</span>
          </Link>
        </div>
        <div id="home-contact" hidden={!contactOpen}><ContactForm locale={locale} /></div>
      </header>

      <section className="col-span-full min-w-0" aria-labelledby="selected-work-heading">
        <h2 id="selected-work-heading" className="text-xl font-semibold">{content.selectedWork}</h2>
        {selectedWork}
      </section>
      <section className="min-w-0 md:col-start-1 md:row-start-1">
        <h2 className="mb-4 text-xl font-semibold md:hidden">{locale === "it" ? "Percorso recente" : "Recent experience"}</h2>
        {current}
      </section>
    </div>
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
