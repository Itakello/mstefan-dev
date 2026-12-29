"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useLivePreview } from "@payloadcms/live-preview-react";
import type { Locale } from "@/lib/i18n/config";
import { localizedPath } from "@/lib/i18n/routing";
import type { PageContent } from "@/lib/cms/types";

type Props = {
  content: PageContent<"home">;
  alternate?: Pick<PageContent<"home">, "title" | "introduction" | "contactAction" | "projectsAction">;
  locale: Locale;
  current: React.ReactNode;
  selectedWork: React.ReactNode;
  activity?: React.ReactNode;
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

function HomeIntro({ content, sizing = false }: { content: NonNullable<Props["alternate"]>; sizing?: boolean }) {
  const Title = sizing ? "div" : "h1";
  return (
    <div inert={sizing} aria-hidden={sizing || undefined} className={sizing ? "invisible" : undefined}>
      <div className="home-portrait">
        {!sizing && <img src="/portrait-2.webp" alt="" />}
      </div>
      <Title className="home-title whitespace-pre-line text-balance text-3xl font-bold tracking-tight sm:text-4xl">{content.title.replace(". ", ".\n")}</Title>
      <p className="max-md:clear-both mt-4 max-w-prose leading-relaxed text-black/70 dark:text-white/70">{content.introduction}</p>
    </div>
  );
}

export function HomeContent({ content, alternate, locale, current, selectedWork, activity }: Props) {
  const [contactState, setContactState] = useState<"closed" | "scrolling" | "arrival" | "open">("closed");
  const contactOpen = contactState === "arrival" || contactState === "open";

  useEffect(() => {
    function openContact() {
      if (window.location.hash === "#home-contact") setContactState("open");
      else setContactState(state => state === "scrolling" ? "closed" : state);
    }
    if (window.location.hash === "#home-contact") setContactState("scrolling");
    window.addEventListener("hashchange", openContact);
    return () => window.removeEventListener("hashchange", openContact);
  }, []);

  useEffect(() => {
    if (contactState === "closed" || contactState === "arrival") return;
    const contact = document.getElementById("home-contact");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (window.location.hash === "#home-contact") contact?.focus({ preventScroll: true });
    contact?.scrollIntoView({ behavior: reduced ? "instant" : "smooth" });
    if (contactState !== "scrolling") return;
    if (reduced) {
      setContactState("arrival");
      return;
    }

    let timer: number;
    function revealAfterScroll() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setContactState("arrival"), 150);
    }
    revealAfterScroll();
    window.addEventListener("scroll", revealAfterScroll);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", revealAfterScroll);
    };
  }, [contactState]);

  function toggleContact() {
    if (contactOpen && window.location.hash === "#home-contact") {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
    setContactState(contactOpen ? "closed" : "open");
  }

  return (
    <div className="journey-layout home-layout">
      <header className="min-w-0">
        <div className="home-intro">
          <HomeIntro content={content} />
          {alternate && <HomeIntro content={alternate} sizing />}
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <button
            type="button"
            aria-expanded={contactOpen}
            aria-controls="home-contact"
            onClick={toggleContact}
            className={`${focus} rounded-xl bg-[hsl(var(--accent))] px-4 py-2.5 font-medium text-white hover:opacity-90`}
          >
            <span className="home-action" data-alternate={alternate?.contactAction}><span>{content.contactAction}</span></span>
          </button>
          <Link href={localizedPath(locale, "/about")} className={`${focus} py-2 text-sm font-medium no-underline`}>
            <span className="home-action" data-alternate={alternate?.projectsAction}>
              <span>{content.projectsAction} <span aria-hidden>↗</span></span>
            </span>
          </Link>
        </div>
        <div id="home-contact" className="scroll-mt-[max(5rem,calc(50svh-9.5rem))]" tabIndex={-1}>
          <div
            inert={!contactOpen}
            className={`grid motion-safe:transition-[grid-template-rows,opacity,visibility] ${
              contactState === "arrival" ? "motion-safe:duration-500 motion-safe:ease-in-out" : "motion-safe:duration-300 motion-safe:ease-out"
            } ${contactOpen ? "grid-rows-[1fr] opacity-100" : "invisible grid-rows-[0fr] opacity-0"}`}
          >
            <div className="min-h-0 overflow-hidden"><ContactForm locale={locale} /></div>
          </div>
        </div>
      </header>

      <section className="col-span-full min-w-0" aria-labelledby="selected-work-heading">
        <h2 id="selected-work-heading" className="text-xl font-semibold">{content.selectedWork}</h2>
        {selectedWork}
      </section>
      <section className="min-w-0 md:col-start-1 md:row-start-1">
        <h2 className="mb-4 text-xl font-semibold md:hidden">{locale === "it" ? "Percorso recente" : "Recent experience"}</h2>
        {current}
      </section>
      {activity}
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
