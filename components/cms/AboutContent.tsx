"use client";

import { AcademicMaterials } from "@/components/AcademicMaterials";

import { MediaPreview } from "@/components/MediaPreview";
import Image from "next/image";
import { useSelectionQuery } from "@/components/useSelectionQuery";
import { selectionSlugs } from "@/lib/selectionSlugs";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Building2, CalendarDays, Download, MapPin, UserRound } from "lucide-react";
import { useLivePreview } from "@payloadcms/live-preview-react";
import { PdfPreview } from "@/components/PdfPreview";
import { BranchTag, RepoToolbar } from "@/components/Branch";
import { CareerGraph, DEFAULT_MAINLINE_COLOR, MAIN_KEY, careerEntryKey } from "@/components/CareerGraph";
import type { Career } from "@/payload-types";
import { withCareerMedia, type CareerContent } from "@/lib/cms/career-media";
import type { Locale } from "@/lib/i18n/config";
import { formatCareerPeriod } from "@/lib/career-timeline";
import { getCopy } from "@/lib/i18n/copy";
import type { PageContent } from "@/lib/cms/types";
import styles from "./AboutContent.module.css";

/** `now` comes from the server render so the graph, periods and hydration agree on one date. */
type Props = { detail?: string | null; className?: string; content: PageContent<"about">; career: CareerContent; locale: Locale; now: number };

function CareerPhoto({ src, alt, width, height, locale }: { src: string; alt: string; width: number; height: number; locale: Locale }) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  return <figure className={styles.photo} style={{ "--photo-ratio": width / height } as CSSProperties} aria-busy={status === "loading"}>
    <Image src={src} alt={alt} width={width} height={height} unoptimized loading="eager"
      onLoad={() => setStatus("ready")} onError={() => setStatus("error")}
      className={`h-auto w-full ${status === "ready" ? "" : "invisible"}`} />
    {status !== "ready" && <span role="status" className={styles.photoStatus}>{status === "loading"
      ? locale === "it" ? "Caricamento foto…" : "Loading photo…"
      : locale === "it" ? "Foto non disponibile." : "Photo unavailable."}</span>}
  </figure>;
}

export function AboutContent({ detail, className, content, career, locale, now }: Props) {
  const copy = getCopy(locale);
  const jobs = career.jobs ?? [];
  const slugs = selectionSlugs(jobs.map(job => (job.branchName ?? "").replace(/^[^/]+\//, "")));
  const [slug, selectSlug] = useSelectionQuery("experience");
  const requested = detail === undefined ? slug : detail;
  const index = requested ? slugs.indexOf(requested) : -1;
  const selected = jobs[index] ?? null;
  const selectedKey = selected ? careerEntryKey(selected, index) : MAIN_KEY;
  const panel = useRef<HTMLElement>(null);
  const panelBody = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (panelBody.current) panelBody.current.scrollTop = 0;
  }, [selectedKey]);
  function select(key: string) {
    selectSlug(slugs[jobs.findIndex((job, i) => careerEntryKey(job, i) === key)] ?? null);
    const body = panelBody.current;
    const story = panel.current;
    if (!body || !story) return;
    body.scrollTop = 0;
    if (getComputedStyle(body).overflowY === "visible" && story.getBoundingClientRect().top < 0) {
      story.scrollIntoView({ block: "start" });
    }
  }
  const documents = (selected?.documents ?? []).flatMap((document) => document.file && typeof document.file === "object" && document.file.url && /^(?:\/(?!\/)|https?:\/\/)/i.test(document.file.url) ? [{ ...document, file: { ...document.file, url: document.file.url } }] : []);
  const results = documents.filter((document) => (selected?.branchName === "education/trento-master" && document.file.filename === "master-grades.pdf") || (selected?.branchName === "education/trento-bachelor" && document.file.filename === "bachelor-grades.pdf"));
  const profilePhoto = content.photo && typeof content.photo === "object" ? content.photo : null;
  const experiencePhoto = selected?.photo && typeof selected.photo === "object" ? selected.photo : null;
  const photo = selected ? experiencePhoto : profilePhoto;
  const photoURL = selected ? photo?.url : photo?.url || "/profile-photo.webp";
  const imageAlt = selected ? experiencePhoto?.alt || `${selected.company} · ${selected.role}` : content.imageAlt;
  const picture = photoURL && <CareerPhoto key={photoURL} src={photoURL} alt={imageAlt} width={photo?.width || 1530} height={photo?.height || 2054} locale={locale} />;
  const paragraphs = selected?.summary?.split(/\r?\n\s*\r?\n/) ?? [];
  const report = selected?.branchName === "work/trento-internship" && picture
    ? paragraphs.findIndex(paragraph => paragraph.includes("pandas-profiling"))
    : -1;
  return (
    <div className={className}>
      {detail === undefined && <header className={styles.pageHeader}>
        <h1>{copy.nav.about}</h1>
        <p>{copy.career.intro}</p>
      </header>}
      <div className={detail === undefined ? styles.layout : undefined}>
        {detail === undefined && <CareerGraph career={career} locale={locale} now={now} selectedKey={selectedKey} onSelect={select} />}
        <section ref={panel} id="career-story" className={styles.panel} aria-label={selected?.company || copy.nav.about}>
          <RepoToolbar path="career" reference={selected?.branchName ?? "master"} />
          <div ref={panelBody} className={styles.panelBody} role="group" tabIndex={0} aria-label={locale === "it" ? "Dettagli dell’esperienza" : "Experience details"}>
            <div className={styles.story} aria-live="polite" aria-atomic="true">
              <div className={styles.column}>
                <article className={styles.text}>
                  <BranchTag as="p" name={selected?.branchName ?? "master"} color={selected ? selected.color : career.mainlineColor || DEFAULT_MAINLINE_COLOR} className={styles.branch} />
                  <header className={styles.storyHeader}>
                    <h2>{selected?.role ?? copy.career.mainTitle}</h2>
                    {selected
                      ? <span className={styles.metadata}>
                        <span><Building2 size={16} aria-hidden="true" />{selected.company}</span>
                        {selected.place && <span><MapPin size={16} aria-hidden="true" />{selected.place}</span>}
                        <span><CalendarDays size={16} aria-hidden="true" />{formatCareerPeriod(selected, locale, now)}</span>
                        {selected.positionTitle && <span><UserRound size={16} aria-hidden="true" />{selected.positionTitle}</span>}
                      </span>
                      : <p className={styles.subtitle}>{copy.career.mainSubtitle}</p>}
                  </header>
                  {report >= 0 ? <>
                    <p className={styles.summary}>{paragraphs.slice(0, report + 1).join("\n\n")}</p>
                    <MediaPreview title={imageAlt} locale={locale}>
                      {enlarge => <div data-preview-stage className={styles.chart}>{picture}{enlarge}</div>}
                    </MediaPreview>
                    {report + 1 < paragraphs.length && <p className={styles.summary}>{paragraphs.slice(report + 1).join("\n\n")}</p>}
                  </> : <>
                    {picture}
                    {selected ? selected.summary && <p className={styles.summary}>{selected.summary}</p> : <>
                      <p>{content.firstParagraph}</p>
                      <p>{content.secondParagraph}</p>
                    </>}
                  </>}
                </article>
                <AcademicMaterials scope={selected?.branchName} locale={locale} />
                {results.map((document) => {
                  const file = document.file;
                  return <a key={document.id || file.id} href={file.url} download={`massimo-stefan-${selected?.branchName === "education/trento-master" ? "masters" : "bachelors"}-exam-results.pdf`} className={styles.results} aria-label={`${locale === "it" ? "Scarica" : "Download"} ${document.title || file.filename || "PDF"} (PDF)`}><Download size={14} aria-hidden="true" />{locale === "it" ? "Risultati degli esami" : "Exam results"}</a>;
                })}
              </div>
            </div>
            {documents.filter((document) => !results.includes(document)).map((document) => {
              const file = document.file;
              return <div key={document.id || file.id} className={styles.document}><PdfPreview title={document.title || file.filename || "PDF"} url={file.url} filename={file.filename} locale={locale} /></div>;
            })}
          </div>
        </section>
      </div>
    </div>
  );
}

export function AboutLivePreview(props: Props) {
  const { data } = useLivePreview<PageContent<"about">>({ initialData: props.content, serverURL: typeof window === "undefined" ? "" : window.location.origin, depth: 1 });
  return <AboutContent {...props} content={data} />;
}

export function AboutCareerLivePreview(props: Props) {
  const { data } = useLivePreview<Career>({ initialData: props.career, serverURL: typeof window === "undefined" ? "" : window.location.origin, depth: 1 });
  return <AboutContent {...props} career={withCareerMedia(data)} />;
}
