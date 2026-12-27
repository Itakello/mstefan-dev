"use client";

import { AppWindow, BriefcaseBusiness, Check, ChevronDown, Filter, GitBranch, GitCommitHorizontal, Globe, GraduationCap, Layers, Microscope, Minus, Search, Wrench, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { filterState, readJourneyFilters, toggleJourneyFilter, writeJourneyFilters } from "@/lib/journeyFilters";
import { PROJECT_TYPES } from "@/lib/projectPublication";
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
  const journeyToggle = useRef<HTMLButtonElement>(null);
  const heading = locale === "it" ? "Percorso" : "Journey";
  function closeOnEscape(event: React.KeyboardEvent) {
    if (event.key !== "Escape" || !expanded || !journeyToggle.current?.offsetWidth) return;
    setExpanded(false);
    journeyToggle.current.focus();
  }
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const filterControl = useRef<HTMLDivElement>(null);
  const filterToggle = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchToggle = useRef<HTMLButtonElement>(null);
  const jobs = career.jobs ?? [];
  const it = locale === "it";
  const projectLabels = getCopy(locale).work.types;
  const projectIcons = { Website: Globe, App: AppWindow, Tool: Wrench, Research: Microscope };
  const groups = [
    {
      key: "experience", icon: GitBranch, label: it ? "Esperienze" : "Experience",
      types: [
        { value: "work", icon: BriefcaseBusiness, label: it ? "Lavoro" : "Work" },
        { value: "education", icon: GraduationCap, label: it ? "Formazione" : "Education" },
        { value: "research", icon: Microscope, label: it ? "Ricerca" : "Research" },
      ].filter(type => jobs.some(job => job.branchName?.startsWith(type.value + "/"))),
    },
    {
      key: "work", icon: GitCommitHorizontal, label: it ? "Progetti" : "Projects",
      types: PROJECT_TYPES.filter(type => items.some(item => item.type === type))
        .map(type => ({ value: type.toLowerCase(), icon: projectIcons[type], label: projectLabels[type] })),
    },
  ] as const;
  const filters = readJourneyFilters(query, groups);
  const filterLabel = it ? "Filtra percorso" : "Filter journey";
  const filterTitle = [filterLabel, ...groups.flatMap(group => {
    if (filters.includes(group.key)) return [group.label];
    const labels = group.types.filter(type => filters.includes(`${group.key}:${type.value}`)).map(type => type.label);
    return labels.length ? [group.label, labels.join(", ")] : [];
  })].join(" · ");
  const { project, experience } = journeySelection(items, jobs, query.get("project"), query.get("experience"));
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
  type Group = (typeof groups)[number];
  function changeFilter(next?: Group, type?: string) {
    if (!next && !filters.length) return;
    if (window.matchMedia("(max-width: 959px)").matches) setExpanded(true);
    const url = new URL(window.location.href);
    writeJourneyFilters(url.searchParams, next ? toggleJourneyFilter(groups, filters, next, type) : []);
    window.history.pushState(null, "", url);
  }
  function filterButton(option?: Group, type?: Group["types"][number]) {
    const pressed = option ? filterState(filters, option, type?.value) : !filters.length;
    const Indicator = pressed === "mixed" ? Minus : Check;
    const selectedGroup = pressed === true && !type;
    const highlight = selectedGroup
      ? "bg-[hsl(var(--accent))] text-white forced-colors:outline forced-colors:outline-2 forced-colors:outline-offset-[-2px] forced-colors:outline-[Highlight] forced-colors:focus-visible:outline-dashed"
      : pressed ? "text-[var(--nav-accent)] hover:bg-[var(--surface-hover)]" : "hover:bg-[var(--surface-hover)]";
    const Icon = type?.icon ?? option?.icon ?? Layers;
    const label = type?.label ?? option?.label ?? (it ? "Tutto" : "All");
    return (
      <button key={type?.value ?? "group"} type="button" data-filter-group={!type || undefined}
        aria-label={type ? `${option?.label} · ${label}` : undefined}
        aria-pressed={pressed} onClick={() => changeFilter(option, type?.value)}
        className={`flex min-h-11 w-full items-center gap-1 rounded-md px-1.5 text-left sm:gap-2 sm:px-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] ${selectedGroup ? "focus-visible:outline-current" : "focus-visible:outline-[hsl(var(--accent))]"} ${type ? "font-normal" : "font-semibold"} ${highlight}`}>
        <Icon size={option && !type ? 16 : 15} aria-hidden="true" className="shrink-0" />
        {label}
        {pressed && <Indicator size={14} strokeWidth={2.5} className="ml-auto shrink-0" aria-hidden="true" />}
      </button>
    );
  }
  function closeFilter() {
    setFilterOpen(false);
    filterToggle.current?.focus({ preventScroll: true });
  }
  function openFilter() {
    flushSync(() => setFilterOpen(true));
    const menu = filterControl.current?.querySelector<HTMLElement>("#journey-filter-options");
    if (!menu) return;
    menu.style.maxHeight = `max(4rem, 100dvh - ${menu.getBoundingClientRect().top}px - 0.5rem)`;
    menu.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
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
    if (expanded && filterToggle.current?.ariaExpanded !== "true") {
      journeyToggle.current?.scrollIntoView({ block: "nearest" });
    }
  }, [expanded]);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="text-2xl font-semibold" aria-label={heading}>
          <span className="hidden min-[960px]:inline">{heading}</span>
          <button ref={journeyToggle} type="button" aria-expanded={expanded}
            aria-label={expanded ? (locale === "it" ? "Chiudi percorso" : "Close journey") : (locale === "it" ? "Espandi percorso" : "Expand journey")}
            className="group flex min-h-11 items-center gap-2 rounded-md min-[960px]:hidden forced-colors:focus-visible:outline forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2"
            onClick={() => setExpanded(!expanded)} onKeyDown={closeOnEscape}>
            {heading}
            <ChevronDown aria-hidden="true" size={20} className="group-aria-expanded:rotate-180 motion-safe:transition-transform motion-safe:duration-200" />
          </button>
        </h1>
        <div className="journey-tools relative flex min-w-0 items-center gap-2">
          <div ref={filterControl} className="shrink-0"
            onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setFilterOpen(false); }}
            onKeyDown={event => { if (event.key === "Escape" && filterOpen) { event.preventDefault(); closeFilter(); } }}>
            <button ref={filterToggle} type="button" aria-expanded={filterOpen} aria-controls="journey-filter-options"
              aria-label={filterTitle} title={filterTitle}
              onClick={filterOpen ? closeFilter : openFilter}
              onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); openFilter(); } }}
              className={`flex size-11 items-center justify-center rounded-lg hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[hsl(var(--accent))] ${!filters.length ? "text-[var(--page-muted)] hover:text-[var(--page-text)]" : "text-[hsl(var(--accent))]"}`}>
              <Filter size={18} fill={!filters.length ? "none" : "currentColor"} aria-hidden="true" />
            </button>
            <div id="journey-filter-options" role="group" aria-label={filterLabel} hidden={!filterOpen}
              className="absolute right-0 top-full z-30 mt-2 w-80 max-w-[calc(100vw-4rem)] overflow-y-auto overscroll-contain rounded-lg border border-[var(--surface-border)] bg-[var(--page-bg)] p-1 shadow-lg"
              onKeyDown={event => {
                const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
                const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
                const target = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
                  : event.key === "ArrowDown" ? (index + 1) % buttons.length : event.key === "ArrowUp" ? (index + buttons.length - 1) % buttons.length : -1;
                if (target >= 0) { event.preventDefault(); buttons[target]?.focus(); }
              }}>
              {filterButton()}
              <div className="mt-1 grid grid-cols-2 gap-1 border-t border-[var(--surface-border)] pt-1">
                {groups.map(option => (
                  <div key={option.key} role="group" aria-label={option.label}>
                    {filterButton(option)}
                    {option.types.map(type => filterButton(option, type))}
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div data-open={searchOpen} className="journey-search flex min-w-0 flex-1 items-center overflow-hidden rounded-lg border border-transparent data-[open=true]:border-[var(--surface-border)]"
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
      <div className="journey-layout" data-expanded={expanded} onKeyDown={closeOnEscape}>
        <JourneyNav filters={filters} expanded={expanded} setExpanded={open => {
          setExpanded(open);
          if (open) journeyToggle.current?.focus({ preventScroll: true });
        }} jobs={career.jobs ?? []} projects={items} locale={locale} now={now} search={search} profileSearchText={[content.firstParagraph, content.secondParagraph]} />
        <div id="journey-detail" className="min-w-0 scroll-mt-4">
          <div key={selection} className="journey-selection">
            {project
              ? <WorkExplorer locale={locale} items={items} stackCatalog={stackCatalog} detail={project} experience={experience} experiencePhoto={experiencePhoto} experienceDocuments={documents} relatedExperience={relatedExperience} now={now} />
              : <AboutContent locale={locale} career={career} content={content} now={now} detail={query.get("experience")} relatedProjects={relatedProjects} filters={filters} />}
          </div>
        </div>
      </div>
    </>
  );
}
