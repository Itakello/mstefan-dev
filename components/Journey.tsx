"use client";

import { Search, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { getCopy } from "@/lib/i18n/copy";
import { experienceProjects, journeySelection, projectOriginExperience } from "@/lib/journeyResearch";
import { selectionSlugs } from "@/lib/selectionSlugs";
import { careerBranchColor } from "@/lib/career-timeline";
import { JourneyNav } from "./JourneyNav";
import { AboutContent } from "./cms/AboutContent";
import { WorkExplorer } from "./WorkExplorer";
import { CareerPhoto } from "./cms/CareerPhoto";
import { PdfPreview } from "./PdfPreview";
import { experienceDocuments } from "@/lib/experienceMedia";

type Props = ComponentProps<typeof AboutContent> & ComponentProps<typeof WorkExplorer>;

export function Journey({career, content, locale, now, items, stackCatalog}: Props) {
  const query = useSearchParams();
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const filter = query.get("show");
  const activeFilter = filter === "experience" || filter === "work" ? filter : "all";
  const options = [
    { key: "all", label: locale === "it" ? "Tutto" : "All" },
    { key: "experience", label: locale === "it" ? "Esperienze" : "Experience" },
    { key: "work", label: locale === "it" ? "Progetti" : "Projects" },
  ] as const;
  const { project, experience } = journeySelection(items, career.jobs ?? [], query.get("project"), query.get("experience"));
  const jobs = career.jobs ?? [];
  const origin = project && projectOriginExperience(project, jobs);
  const originSlugs = selectionSlugs(jobs.map(job => (job.branchName ?? "").replace(/^[^/]+\//, "")));
  const relatedExperience = origin ? {
    href: `/${locale}/about?experience=${originSlugs[jobs.indexOf(origin)]}`,
    title: origin.role,
    company: origin.company,
    color: careerBranchColor(origin.branchName, origin.color),
  } : undefined;
  const relatedProjects = experienceProjects(experience, jobs, items);
  const photo = experience?.photo && typeof experience.photo === "object" ? experience.photo : null;
  const experiencePhoto = photo?.url && <CareerPhoto key={photo.url} src={photo.url}
    alt={photo.alt || `${experience!.company} · ${experience!.role}`} width={photo.width || 1530} height={photo.height || 2054} locale={locale} />;
  const documents = experienceDocuments(experience).map(document => <div key={document.id || document.file.id} className="mt-6 min-w-0">
    <PdfPreview title={document.title || document.file.filename || "PDF"} url={document.file.url} filename={document.file.filename} locale={locale} />
  </div>);
  function changeFilter(value: string) {
    if (value === activeFilter) return;
    setExpanded(true);
    const url = new URL(window.location.href);
    if (value === "all") url.searchParams.delete("show");
    else url.searchParams.set("show", value);
    if (value === "experience" && !experience) url.searchParams.delete("project");
    if (value === "work") {
      url.searchParams.delete("experience");
      if (project) url.searchParams.set("project", project.slug ?? project.id);
      else if (!url.searchParams.has("project") && items.length) url.searchParams.set("project", items[0].slug ?? items[0].id);
    }
    window.history.pushState(null, "", url);
  }
  const title = project?.name ?? getCopy(locale).metadata.about.title;
  useLayoutEffect(() => {
    document.title = `${title} · Massimo Stefan`;
  }, [title]);
  const selection = project?.id ?? query.get("experience");
  useLayoutEffect(() => {
    const detail = document.getElementById("journey-detail");
    if (!detail) return;
    detail.scrollTop = 0;
    if (detail.getBoundingClientRect().top < 0) detail.scrollIntoView({block: "start"});
  }, [selection]);
  useLayoutEffect(() => {
    if (!expanded || !window.matchMedia("(max-width: 959px)").matches) return;
    const panel = document.getElementById("journey-detail")?.parentElement;
    if (panel && panel.getBoundingClientRect().top < 0) panel.scrollIntoView({block: "start"});
  }, [expanded]);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="text-2xl font-semibold">{locale === "it" ? "Percorso" : "Journey"}</h1>
        <div role="group" data-expanded={expanded} aria-label={locale === "it" ? "Filtra percorso" : "Filter journey"} className="journey-filters flex w-fit gap-1 rounded-lg border border-[var(--surface-border)] p-1">
          {options.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={activeFilter === key}
              onClick={() => changeFilter(key)}
              className={`min-h-11 rounded-md px-3 text-sm font-medium min-[960px]:min-h-9 ${activeFilter === key ? "bg-[hsl(var(--accent))] text-white forced-colors:outline forced-colors:outline-2 forced-colors:outline-[Highlight] forced-colors:outline-offset-[-2px]" : "hover:bg-[var(--surface-hover)]"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="journey-search flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--page-bg)] px-3">
          <Search size={16} aria-hidden="true" className="shrink-0 text-[var(--page-muted)]" />
          <input ref={searchInput} type="search" value={search} onFocus={() => setExpanded(true)} onChange={event => { setSearch(event.target.value); setExpanded(true); }}
            onKeyDown={event => { if (event.key === "Escape" && search) { event.preventDefault(); setSearch(""); } }}
            aria-label={locale === "it" ? "Cerca nel percorso" : "Search journey"} placeholder={locale === "it" ? "Cerca…" : "Search…"}
            className="min-h-11 w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[var(--page-muted)] sm:text-sm" />
          {search && <button type="button" className="-mr-3 flex size-11 shrink-0 items-center justify-center text-[var(--page-muted)] hover:text-[var(--page-text)]" aria-label={locale === "it" ? "Cancella ricerca" : "Clear search"} onClick={() => { setSearch(""); searchInput.current?.focus(); }}><X size={16} aria-hidden="true" /></button>}
        </div>
      </div>
      <div className="journey-layout" data-expanded={expanded}>
        <JourneyNav expanded={expanded} setExpanded={setExpanded} jobs={career.jobs ?? []} projects={items} locale={locale} now={now} search={search} profileSearchText={[content.firstParagraph, content.secondParagraph]} />
        <div id="journey-detail" className="min-w-0 scroll-mt-4">
          <div key={selection} className="journey-selection">
            {project
              ? <WorkExplorer locale={locale} items={items} stackCatalog={stackCatalog} detail={project} experience={experience} experiencePhoto={experiencePhoto} experienceDocuments={documents} relatedExperience={relatedExperience} now={now} />
              : <AboutContent locale={locale} career={career} content={content} now={now} detail={query.get("experience")} relatedProjects={relatedProjects} />}
          </div>
        </div>
      </div>
    </>
  );
}
