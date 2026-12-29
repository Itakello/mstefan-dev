"use client";

import { AcademicMaterials, projectMaterialsScope } from "@/components/AcademicMaterials";

import { experienceDocuments } from "@/lib/experienceMedia";
import { ImageDownload } from "@/components/ImageDownload";
import { MediaToolbar } from "@/components/MediaToolbar";
import { MediaPreview } from "@/components/MediaPreview";
import { CareerPhoto } from "./CareerPhoto";
import type { ShowcaseWebsite } from "@/lib/websiteShowcase";
import { JourneyRelationLink } from "@/components/JourneyRelationLink";
import { writeJourneyFilters } from "@/lib/journeyFilters";
import { experienceChildren, projectExperience, journeyRelations } from "@/lib/journeyResearch";
import { useSelectionQuery } from "@/components/useSelectionQuery";
import { selectionSlugs } from "@/lib/selectionSlugs";
import { useEffect, useRef } from "react";
import { JourneyIcon } from "@/components/JourneyIcon";
import { Building2, CalendarDays, Download, MapPin, UserRound } from "lucide-react";
import { useLivePreview } from "@payloadcms/live-preview-react";
import { PdfPreview } from "@/components/PdfPreview";
import { JourneyCategory } from "@/components/JourneyCategory";
import { BranchTag, RepoToolbar } from "@/components/Branch";
import { CareerGraph, DEFAULT_MAINLINE_COLOR, MAIN_KEY, careerEntryKey } from "@/components/CareerGraph";
import type { Career } from "@/payload-types";
import { withCareerMedia, type CareerContent } from "@/lib/cms/career-media";
import type { Locale } from "@/lib/i18n/config";
import { careerBranchColor, formatCareerPeriod } from "@/lib/career-timeline";
import { getCopy } from "@/lib/i18n/copy";
import type { PageContent } from "@/lib/cms/types";
import styles from "./AboutContent.module.css";

/** `now` comes from the server render so the graph, periods and hydration agree on one date. */
type Props = { filters?: string[]; relatedProjects?: ShowcaseWebsite[]; detail?: string | null; className?: string; content: PageContent<"about">; career: CareerContent; locale: Locale; now: number };


export function AboutContent({ detail, filters = [], relatedProjects, className, content, career, locale, now }: Props) {
  const copy = getCopy(locale);
  const jobs = career.jobs ?? [];
  const slugs = selectionSlugs(jobs.map(job => (job.branchName ?? "").replace(/^[^/]+\//, "")));
  const [slug, selectSlug] = useSelectionQuery("experience");
  const requested = detail === undefined ? slug : detail;
  const index = requested ? slugs.indexOf(requested) : -1;
  const selected = jobs[index] ?? null;
  const children = selected || relatedProjects ? experienceChildren(selected, jobs, relatedProjects ?? []) : [];
  function relationHref(selection: { experience: string } | { project: string }) {
    const params = new URLSearchParams(selection);
    writeJourneyFilters(params, filters);
    return `/${locale}/about?${params}`;
  }
  const parent = selected?.parentBranchName ? jobs.find(job => job !== selected && job.branchName === selected.parentBranchName) : undefined;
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
  const documents = experienceDocuments(selected);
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
                    <h2 className="journey-title">{selected && <JourneyIcon entry={selected} />}{selected?.role ?? copy.career.mainTitle}</h2>
                    {selected
                      ? <span className={styles.metadata}>
                        <span><Building2 size={16} aria-hidden="true" />{selected.company}</span>
                        {selected.place && <span><MapPin size={16} aria-hidden="true" />{selected.place}</span>}
                        <span><CalendarDays size={16} aria-hidden="true" />{formatCareerPeriod(selected, locale, now)}</span>
                        <JourneyCategory branch={selected.branchName} locale={locale} />
                        {selected.positionTitle && <span><UserRound size={16} aria-hidden="true" />{selected.positionTitle}</span>}
                      </span>
                      : <p className={styles.subtitle}>{copy.career.mainSubtitle}</p>}
                  </header>
                  {report >= 0 ? <>
                    <p className={styles.summary}>{paragraphs.slice(0, report + 1).join("\n\n")}</p>
                    <MediaPreview title={imageAlt} locale={locale}>
                      {enlarge => <div data-media-viewer><div data-preview-stage className={styles.chart}>{picture}</div><div className="media-details"><MediaToolbar actions={<>{photoURL && <ImageDownload url={photoURL} title={imageAlt} locale={locale} />}{enlarge}</>} /></div></div>}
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
                {parent && <section className="w-full min-w-0 text-sm" aria-label={locale === "it" ? "Esperienza collegata" : "Related experience"}>
                  <h3 className="mb-1 font-semibold">{locale === "it" ? "Esperienza collegata" : "Related experience"}</h3>
                  <JourneyRelationLink href={relationHref({ experience: slugs[jobs.indexOf(parent)] })}
                    kind="experience" title={parent.role} context={parent.company}
                    color={careerBranchColor(parent.branchName, parent.color)} />
                </section>}
                {(Boolean(relatedProjects?.length) || children.length > 0) && <section className="w-full min-w-0 text-sm" aria-label={locale === "it" ? "Progetti ed esperienze" : "Projects and experiences"}>
                  <h3 className="mb-1 font-semibold">{locale === "it" ? "Progetti ed esperienze" : "Projects and experiences"}</h3>
                  <ul className={`divide-y divide-[var(--surface-border)] ${selected ? "" : styles.profileLinks}`}>
                    {journeyRelations(relatedProjects ?? [], children, jobs).map(relation => {
                      if ("child" in relation) {
                        const { child } = relation;
                        const slug = slugs[jobs.indexOf(child)];
                        return <li key={`experience:${slug}`}>
                          <JourneyRelationLink href={relationHref({ experience: slug })}
                            kind="experience" title={child.role} context={child.company}
                            color={careerBranchColor(child.branchName, child.color)} />
                        </li>;
                      }
                      const { project, combined } = relation;
                      const owner = projectExperience(project, jobs);
                      return <li key={project.id}>
                        <JourneyRelationLink href={relationHref({ project: project.slug ?? project.id })}
                          kind={combined ? "experience" : "project"} title={project.name}
                          context={combined?.role ?? (project.type ? copy.work.types[project.type] : undefined)}
                          color={careerBranchColor(owner?.branchName, owner?.color) ?? DEFAULT_MAINLINE_COLOR} />
                      </li>;
                    })}
                  </ul>
                </section>}
                <AcademicMaterials scope={selected?.branchName} locale={locale} />
                {(selected?.branchName === "research/mobs-fbk" || (selected?.branchName === "education/trento-master" && !jobs.some(job => job.branchName === "research/mobs-fbk") && !relatedProjects?.some(project => projectMaterialsScope(project.sourceUrl) === "llm-simulator"))) && <a className="py-2 text-sm underline underline-offset-4" href="/academic/trento-master/prison-experiment.pdf" target="_blank" rel="noopener noreferrer">{locale === "it" ? "LLM Prison Experiment · Report preliminare" : "LLM Prison Experiment · Preliminary report"} (PDF)</a>}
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
