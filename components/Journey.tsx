"use client";

import { Check, Filter, Search, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { getCopy } from "@/lib/i18n/copy";
import { experienceProjects, experienceSlugs, experienceTitle, journeySelection, projectOriginExperience } from "@/lib/journeyResearch";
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const filterControl = useRef<HTMLDivElement>(null);
  const filterToggle = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchToggle = useRef<HTMLButtonElement>(null);
  const filter = query.get("show");
  const activeFilter = filter === "experience" || filter === "work" ? filter : "all";
  const options = [
    { key: "all", label: locale === "it" ? "Tutto" : "All" },
    { key: "experience", label: locale === "it" ? "Esperienze" : "Experience" },
    { key: "work", label: locale === "it" ? "Progetti" : "Projects" },
  ] as const;
  const filterLabel = locale === "it" ? "Filtra percorso" : "Filter journey";
  const selectedFilter = options.find(option => option.key === activeFilter);
  const filterTitle = activeFilter === "all" ? filterLabel : `${filterLabel} · ${selectedFilter!.label}`;
  const { project, experience } = journeySelection(items, career.jobs ?? [], query.get("project"), query.get("experience"));
  const jobs = career.jobs ?? [];
  const origin = project && projectOriginExperience(project, jobs);
  const originSlugs = experienceSlugs(jobs);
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
    closeFilter();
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
  function closeFilter() {
    setFilterOpen(false);
    filterToggle.current?.focus({ preventScroll: true });
  }
  function openFilter() {
    flushSync(() => setFilterOpen(true));
    filterControl.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!filterOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !filterControl.current?.contains(event.target)) setFilterOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [filterOpen]);
  function closeSearch() {
    setSearch("");
    setSearchOpen(false);
    searchToggle.current?.focus({ preventScroll: true });
  }
  function openSearch() {
    flushSync(() => setSearchOpen(true));
    searchInput.current?.focus();
  }
  const title = project?.name ?? (experience ? experienceTitle(experience) : getCopy(locale).metadata.about.title);
  useLayoutEffect(() => {
    document.title = `${title} · Massimo Stefan`;
  }, [title]);
  useEffect(() => {
    // The parent router patches history.pushState in its own effect.
    queueMicrotask(() => window.dispatchEvent(new Event("journey-ready")));
  }, []);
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
        <div className="journey-tools relative flex min-w-0 items-center gap-2">
          <div ref={filterControl} className="shrink-0"
            onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setFilterOpen(false); }}
            onKeyDown={event => { if (event.key === "Escape" && filterOpen) { event.preventDefault(); closeFilter(); } }}>
            <button ref={filterToggle} type="button" aria-expanded={filterOpen} aria-controls="journey-filter-options"
              aria-label={filterTitle} title={filterTitle}
              onClick={filterOpen ? closeFilter : openFilter}
              onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); openFilter(); } }}
              className={`flex size-[46px] items-center justify-center rounded-lg border border-[var(--surface-border)] hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[hsl(var(--accent))] ${activeFilter === "all" ? "text-[var(--page-muted)] hover:text-[var(--page-text)]" : "text-[hsl(var(--accent))]"}`}>
              <Filter size={18} fill={activeFilter === "all" ? "none" : "currentColor"} aria-hidden="true" />
            </button>
            <div id="journey-filter-options" role="group" aria-label={filterLabel} hidden={!filterOpen}
              className={`absolute top-full z-30 mt-2 w-44 rounded-lg border border-[var(--surface-border)] bg-[var(--page-bg)] p-1 shadow-lg ${searchOpen ? "left-0" : "right-0"}`}
              onKeyDown={event => {
                const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
                const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
                const target = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
                  : event.key === "ArrowDown" ? (index + 1) % buttons.length : event.key === "ArrowUp" ? (index + buttons.length - 1) % buttons.length : -1;
                if (target >= 0) { event.preventDefault(); buttons[target]?.focus(); }
              }}>
              {options.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={activeFilter === key}
                  onClick={() => changeFilter(key)}
                  className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-3 text-left text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[hsl(var(--accent))] ${activeFilter === key ? "bg-[hsl(var(--accent))] text-white forced-colors:outline forced-colors:outline-2 forced-colors:outline-[Highlight] forced-colors:outline-offset-[-2px]" : "hover:bg-[var(--surface-hover)]"}`}
                >
                  {label}
                  {activeFilter === key && <Check size={16} aria-hidden="true" />}
                </button>
              ))}
            </div>
          </div>
          <div data-open={searchOpen} className="journey-search flex min-w-0 flex-1 items-center overflow-hidden rounded-lg border border-[var(--surface-border)] bg-[var(--page-bg)]"
            onKeyDown={event => { if (event.key === "Escape" && searchOpen) { event.preventDefault(); closeSearch(); } }}>
            <div id="journey-search-field" className={searchOpen ? "flex min-w-0 flex-1 items-center gap-2 pl-3" : "hidden"}>
              <Search size={16} aria-hidden="true" className="shrink-0 text-[var(--page-muted)]" />
              <input ref={searchInput} type="search" value={search} onFocus={() => setExpanded(true)} onChange={event => { setSearch(event.target.value); setExpanded(true); }}
                aria-label={locale === "it" ? "Cerca nel percorso" : "Search journey"} placeholder={locale === "it" ? "Cerca…" : "Search…"}
                className="min-h-11 w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[var(--page-muted)] sm:text-sm" />
            </div>
            <button ref={searchToggle} type="button" aria-expanded={searchOpen} aria-controls="journey-search-field"
              aria-label={searchOpen ? (locale === "it" ? "Chiudi ricerca" : "Close search") : (locale === "it" ? "Apri ricerca" : "Open search")}
              onClick={searchOpen ? closeSearch : openSearch} className="ml-auto flex size-11 shrink-0 items-center justify-center rounded-lg text-[var(--page-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--page-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[hsl(var(--accent))]">
              {searchOpen ? <X size={18} aria-hidden="true" /> : <Search size={18} aria-hidden="true" />}
            </button>
          </div>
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
