"use client";

import { conversationFor } from "@/lib/conversations";
import { HighlightingComparison, REC_COMPARISON_URL } from "./HighlightingComparison";
import { ConversationPreview } from "./ConversationPreview";
import { AcademicMaterials, projectAcademicDocumentUrls, projectMaterialsScope } from "@/components/AcademicMaterials";
import { JourneyRelationLink } from "./JourneyRelationLink";

import { useSelectionQuery } from "./useSelectionQuery";
import { BookOpen, Images, Presentation, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Monitor, Smartphone, Trophy, Building2, MapPin, CalendarDays } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DocumentPreview } from "@/components/DocumentPreview";
import { ImageDownload } from "./ImageDownload";
import { MediaToolbar } from "@/components/MediaToolbar";
import { MediaPreview } from "@/components/MediaPreview";
import { PreviewArrows } from "@/components/PreviewArrows";
import { StackBadge } from "@/components/StackBadge";
import { BrandIcon } from "@/components/BrandIcon";
import { BranchTag, RepoToolbar } from "@/components/Branch";
import { formatCareerPeriod } from "@/lib/career-timeline";
import type { CareerContent } from "@/lib/cms/career-media";
import { ICON_LINK_COLOR_CLASS } from "@/lib/iconStyles";
import { StackCategoryIcon } from "@/components/StackCategoryIcon";
import { displayStackCategory, groupStackEntries, projectStackLabels, resolveProjectStack } from "@/lib/stack";
import type { WebsiteStackState } from "@/lib/websiteStack";
import { getCopy } from "@/lib/i18n/copy";
import type { Locale } from "@/lib/i18n/config";
import { isWorkVideo, type ShowcaseWebsite, websitePreviewUrl } from "@/lib/websiteShowcase";

function galleryLabel(label: string) {
  return label.split("·").map(part => part.trim()).find(Boolean) ?? "";
}

function WorkMediaItem({ url, title, mobile, unavailable, direction, onSize }: { url: string; title: string; mobile: boolean; unavailable: string; direction: number; onSize: (ratio: number) => void }) {
  const video = isWorkVideo(url);
  const image = useRef<HTMLImageElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const reducedMotion = useReducedMotion();
  const present = useIsPresent();
  useEffect(() => {
    if (player.current?.videoWidth && player.current.videoHeight) {
      onSize(player.current.videoWidth / player.current.videoHeight);
    }
    if (image.current?.complete) {
      if (image.current.naturalWidth === 0) setFailed(true);
      else onSize(image.current.naturalWidth / image.current.naturalHeight);
    }
  }, []);
  return (
    <motion.div className="absolute inset-0 flex justify-center" custom={direction} aria-hidden={!present}
      variants={{ enter: (step: number) => ({ x: reducedMotion ? 0 : `${step * 100}%` }), exit: (step: number) => ({ x: reducedMotion ? 0 : `${step * -100}%` }) }}
      initial="enter" animate={{ x: 0 }} exit="exit" transition={{ duration: reducedMotion ? 0 : 0.26, ease: [0.22, 0.61, 0.36, 1] }}>
      {failed ? <p role="status" className="text-sm text-black/60 dark:text-white/60">{unavailable}</p> : video ? <video ref={player} src={url} poster={url.replace(/\.mp4$/, ".png")} aria-label={title} controls playsInline preload="metadata"
        className="h-full w-full object-contain" onLoadedMetadata={event => {
          const { videoWidth, videoHeight } = event.currentTarget;
          if (present && videoWidth && videoHeight) onSize(videoWidth / videoHeight);
        }} onError={() => setFailed(true)}>{unavailable}</video> : <img ref={image} src={url} alt={title} width={mobile ? 390 : 1280} height={mobile ? 844 : 800}
        className="h-full w-auto max-w-full object-contain"
        draggable={false} onLoad={event => { if (present) onSize(event.currentTarget.naturalWidth / event.currentTarget.naturalHeight); }} onError={() => setFailed(true)} />}
    </motion.div>
  );
}

export function WorkExplorer({ locale, items, stackCatalog, detail, experience, experiencePhoto, experienceDocuments, relatedExperience, now = Date.now() }: { experiencePhoto?: ReactNode; experienceDocuments?: ReactNode; relatedExperience?: { href: string; title: string; company?: string; color?: string }; experience?: NonNullable<CareerContent["jobs"]>[number]; now?: number; detail?: ShowcaseWebsite; locale: Locale; items: ShowcaseWebsite[]; stackCatalog: WebsiteStackState }) {
  const copy = getCopy(locale);
  const [documentKind, setDocumentKind] = useState<"photos" | "paper" | "slides">("photos");
  const [imageSize, setImageSize] = useState<{ url: string; ratio: number } | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageDirection, setPageDirection] = useState(1);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const [mobile, setMobile] = useState(false);
  const stackScroll = useRef<HTMLDivElement>(null);
  const [moreStack, setMoreStack] = useState(false);
  const [moreStackColumns, setMoreStackColumns] = useState(false);
  const [stackScrollable, setStackScrollable] = useState(false);
  const [stackLabel, setStackLabel] = useState<{ name: string; category: string; right: number; top: number } | null>(null);
  const dismissStackLabel = () => {
    setStackLabel(null);
    stackScroll.current?.querySelectorAll<HTMLDetailsElement>("details[open]").forEach(detail => { detail.open = false; });
  };
  const updateStackLabel = () => {
    const scroller = stackScroll.current;
    const focused = document.activeElement;
    if (scroller && focused instanceof HTMLElement && focused.matches("summary") && scroller.contains(focused)) {
      const rect = focused.getBoundingClientRect();
      const viewport = scroller.getBoundingClientRect();
      if (rect.bottom > Math.max(0, viewport.top) && rect.top < Math.min(window.innerHeight, viewport.bottom) && rect.right > Math.max(0, viewport.left) && rect.left < Math.min(window.innerWidth, viewport.right)) {
        showStackLabel(focused, focused.dataset.stackName!, focused.dataset.stackCategory ?? "");
      } else dismissStackLabel();
    } else dismissStackLabel();
  };
  useEffect(() => {
    window.addEventListener("scroll", updateStackLabel, true);
    window.addEventListener("resize", dismissStackLabel);
    return () => {
      window.removeEventListener("scroll", updateStackLabel, true);
      window.removeEventListener("resize", dismissStackLabel);
    };
  }, []);
  const showStackLabel = (element: HTMLElement, name: string, category: string) => {
    const rect = element.getBoundingClientRect();
    setStackLabel({ name, category, right: Math.min(window.innerWidth - 168, Math.max(8, window.innerWidth - rect.right)), top: Math.min(rect.bottom + 6, window.innerHeight - 60) });
  };
  const updateStackOverflow = () => {
    const element = stackScroll.current;
    setStackScrollable(Boolean(element && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1)));
    setMoreStack(Boolean(element && element.scrollHeight > element.clientHeight + element.scrollTop + 1));
    setMoreStackColumns(Boolean(element && element.scrollWidth > element.clientWidth + element.scrollLeft + 1));
  };
  const [requested, selectSlug] = useSelectionQuery("project");
  const selected = detail ?? items.find(item => item.slug === requested)
    ?? items.find(item => item.id === requested || item.name === requested) ?? items[0];
  useEffect(() => {
    setDocumentKind("photos");
    setPageIndex(0);
  }, [selected?.id]);
  useEffect(() => {
    const element = stackScroll.current;
    if (!element) return;
    element.scrollTop = 0;
    element.scrollLeft = 0;
    setStackLabel(null);
    const observer = new ResizeObserver(updateStackOverflow);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    updateStackOverflow();
    return () => observer.disconnect();
  }, [selected?.id, stackCatalog]);
  if (!selected) return null;
  const itemsByYear = new Map<string | undefined, ShowcaseWebsite[]>();
  for (const item of items) {
    const group = itemsByYear.get(item.year);
    if (group) group.push(item);
    else itemsByYear.set(item.year, [item]);
  }
  const previewPages = selected.previewImages?.length
    ? selected.previewImages.map(image => ({ label: image.label, screenshots: { desktop: image.url, mobile: image.url } }))
    : selected.screenshotPages;
  const selectedPage = previewPages?.[pageIndex] || previewPages?.[0];
  const label = selectedPage && galleryLabel(selectedPage.label);
  const caption = selectedPage && previewPages && (
    <span className="media-caption gallery-caption" aria-live="polite" aria-atomic="true">
      <span className="gallery-label" title={label}>{label}</span>{" "}
      <span className="shrink-0 whitespace-nowrap text-[var(--page-muted)]">· {pageIndex + 1} / {previewPages.length}</span>
    </span>
  );
  const screenshotUrl = selectedPage?.screenshots[mobile ? "mobile" : "desktop"];
  const conversation = screenshotUrl && conversationFor(screenshotUrl);
  const comparison = selected.previewImages && screenshotUrl === REC_COMPARISON_URL;
  const hasConversations = previewPages?.some(page => conversationFor(page.screenshots.desktop));
  const mobileCapture = screenshotUrl && /-mobile\.png(?:\?|$)/.test(screenshotUrl);
  const initialRatio = mobileCapture ? 1080 / 2400 : screenshotUrl === "/work-previews/plantalot-design.png" ? 388 / 840 : 8 / 5;
  const imageRatio = imageSize && imageSize.url === screenshotUrl ? imageSize.ratio : initialRatio;
  const activeVideo = Boolean(screenshotUrl && isWorkVideo(screenshotUrl));
  const hasVideo = selected.previewImages?.some(item => isWorkVideo(item.url));
  const activeKind = documentKind === "photos" && screenshotUrl ? "photos" : documentKind === "slides" && selected.slidesUrl ? "slides" : selected.paperUrl ? "paper" : selected.slidesUrl ? "slides" : "photos";
  const visitUrl = websitePreviewUrl(selected, locale);
  const groups = groupStackEntries(resolveProjectStack(projectStackLabels(selected), stackCatalog.entries));
  const metadata = [experience ? undefined : selected.year, groups.length ? undefined : selected.language].filter(Boolean);
  const linkClass = `inline-flex items-center gap-2 py-2 text-sm font-medium ${ICON_LINK_COLOR_CLASS}`;
  const materialsScope = projectMaterialsScope(selected.sourceUrl, selected.slug);
  const academicDocumentUrls = projectAcademicDocumentUrls(materialsScope);
  const paperAlreadyListed = selected.paperUrl && academicDocumentUrls?.includes(new URL(selected.paperUrl, "https://www.mstefan.dev").href);
  const slidesAlreadyListed = selected.slidesUrl && academicDocumentUrls?.includes(new URL(selected.slidesUrl, "https://www.mstefan.dev").href);
  const hasResources = Boolean(visitUrl || selected.sourceUrl || selected.paperUrl || selected.publication || selected.publicationUrl || selected.articleUrl || selected.slidesUrl || materialsScope);
  const paperProvider = selected.paperUrl && new URL(selected.paperUrl, "https://www.mstefan.dev").hostname === "arxiv.org" ? "arXiv" : undefined;
  const articleProvider = selected.articleUrl ? new URL(selected.articleUrl).hostname === "magazine.fbk.eu" ? "FBK Magazine" : new URL(selected.articleUrl).hostname : undefined;
  const selectProject = (id: string) => { selectSlug(items.find(item => item.id === id)?.slug ?? id); };
  const changePreview = (direction: number) => {
    const count = previewPages?.length ?? 0;
    if (count < 2) return;
    setPageDirection(direction);
    setPageIndex(index => (index + direction + count) % count);
  };
  const mediaControls = [screenshotUrl, selected.paperUrl, selected.slidesUrl].filter(Boolean).length > 1 && <div role="group" aria-label={copy.work.research} className="media-type-selector flex w-fit gap-1 rounded-lg border border-[var(--surface-border)] p-1">
          {([{ kind: "photos", url: screenshotUrl, label: hasVideo || hasConversations ? "Media" : copy.work.photos, Icon: Images }, { kind: "paper", url: selected.paperUrl, label: copy.work.paper, Icon: BookOpen }, { kind: "slides", url: selected.slidesUrl, label: copy.work.slides, Icon: Presentation }] as const).filter(resource => resource.url).map(resource => (
            <button key={resource.kind} type="button" aria-pressed={activeKind === resource.kind} onClick={() => setDocumentKind(resource.kind)} className={`inline-flex items-center gap-1 rounded-md px-2 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[hsl(var(--accent))] ${activeKind === resource.kind ? "bg-[hsl(var(--accent))] text-white forced-colors:outline forced-colors:outline-2 forced-colors:outline-[Highlight] forced-colors:outline-offset-[-2px]" : "hover:bg-black/5 dark:hover:bg-white/5"}`}><resource.Icon size={16} aria-hidden /><span>{resource.label}</span></button>
          ))}
        </div>;
  return (
    <div className={detail ? "" : "mt-8 grid min-w-0 gap-8 lg:grid-cols-[288px_minmax(0,1fr)] lg:gap-6"}>
      {!detail && <>
      <label className="block min-w-0 text-sm font-medium lg:hidden">
        {copy.work.selectorLabel}
        <select value={selected.id} onChange={event => selectProject(event.target.value)} className="mt-2 block w-full min-w-0 rounded-lg border border-[var(--surface-border)] bg-[var(--page-bg)] px-3 py-3 text-base text-[var(--page-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[hsl(var(--accent))]">
          {Array.from(itemsByYear, ([year, projects]) => (
            <optgroup key={year ?? ""} label={year ?? copy.work.undated}>
              {projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      <nav aria-label={copy.work.selectorLabel} className="hidden self-start lg:block">
        {Array.from(itemsByYear, ([year, projects]) => (
          <section key={year ?? ""} className="mb-4 last:mb-0">
            <h2 className="px-4 pb-1 text-sm font-medium text-[var(--page-muted)]">{year ?? copy.work.undated}</h2>
            {projects.map(item => <button key={item.id} type="button" onClick={() => selectProject(item.id)}
              aria-label={copy.websites.selectSite(item.name)} aria-current={item.id === selected.id ? "true" : undefined}
              className={`block w-full border-b border-black/10 px-4 py-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[hsl(var(--accent))] dark:border-white/10 ${item.id === selected.id ? "bg-[var(--surface-selected)]" : "hover:bg-[var(--surface-hover)]"}`}>
              <span className="flex flex-wrap items-center gap-2"><span className="font-semibold [overflow-wrap:anywhere]">{item.name}</span>{item.type && <span className="work-category" data-category={item.type}>{copy.work.types[item.type]}</span>}</span>
              <span className="mt-1 line-clamp-1 text-sm leading-5 text-black/60 dark:text-white/60">{item.shortDescription || item.description}</span>
            </button>)}
          </section>
        ))}
      </nav>
      </>}
      <section aria-labelledby="selected-work-title" className="min-w-0 self-start overflow-hidden rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-bg)]">
        <RepoToolbar path="work" reference={`${items.indexOf(selected) + 1} / ${items.length}`} />
        <div className="p-4 sm:p-6" data-work-content>
        <div className="grid grid-cols-1 gap-5">
          <div className="min-w-0">
            {experience && <BranchTag as="p" name={experience.branchName} color={experience.color} className="mb-2" />}
            <h2 id="selected-work-title" className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]">{selected.name}</h2>
            {experience && <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-sm text-[var(--page-muted)]">
              <span className="inline-flex items-center gap-1.5"><Building2 size={16} aria-hidden />{experience.company}</span>
              {experience.place && <span className="inline-flex items-center gap-1.5"><MapPin size={16} aria-hidden />{experience.place}</span>}
              <span className="inline-flex items-center gap-1.5"><CalendarDays size={16} aria-hidden />{formatCareerPeriod(experience, locale, now)}</span>
              <span>{experience.role}</span>
            </div>}
            {(selected.type || metadata.length > 0) && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-black/55 dark:text-white/55">
              {metadata.length > 0 && <span>{metadata.join(" · ")}</span>}
              {selected.type && <span className="work-category" data-category={selected.type}>{copy.work.types[selected.type]}</span>}
            </div>}
            {(screenshotUrl || selected.paperUrl || selected.slidesUrl) && <section aria-label={selected.paperUrl || selected.slidesUrl ? copy.work.research : copy.work.media} className="my-4">
            <MediaPreview key={selected.id} title={selected.name} locale={locale} controls={mediaControls}>{enlarge => <>
            {activeKind === "photos" && screenshotUrl && <div data-media-viewer data-media-photos className="mx-auto" style={{ width: conversation || comparison ? "100%" : `min(100%, calc(min(620px, 70svh) * ${imageRatio} + 24px))`, "--preview-ratio": imageRatio } as CSSProperties}>
                <div data-work-preview data-preview-stage data-comparison={comparison || undefined} className="media-frame" style={{ touchAction: activeVideo ? undefined : "pan-y pinch-zoom" }}
                  onTouchStart={event => { swipeStart.current = !activeVideo && event.touches.length === 1 && window.matchMedia("(max-width: 639px)").matches ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; }}
                  onTouchCancel={() => { swipeStart.current = null; }}
                  onTouchEnd={event => {
                    const start = swipeStart.current;
                    swipeStart.current = null;
                    if (!start || !event.changedTouches.length) return;
                    const dx = event.changedTouches[0].clientX - start.x;
                    const dy = event.changedTouches[0].clientY - start.y;
                    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) changePreview(dx < 0 ? 1 : -1);
                  }}>
                  {comparison ? <HighlightingComparison url={screenshotUrl} locale={locale} unavailable={copy.websites.unavailable} /> : conversation ? <ConversationPreview conversation={conversation} /> : <div className="relative overflow-hidden" style={{ aspectRatio: imageRatio }}>
                  <AnimatePresence key={`${selected.id}-${mobile}`} initial={false} custom={pageDirection}>
                    <WorkMediaItem key={screenshotUrl} url={screenshotUrl} title={selected.previewImages?.length ? `${selected.name}: ${selectedPage.label}` : `${mobile ? copy.work.mobile : copy.work.desktop}: ${copy.websites.previewTitle(selected.name)}`} mobile={mobile && !selected.previewImages?.length} unavailable={copy.websites.unavailable} direction={pageDirection} onSize={ratio => setImageSize({ url: screenshotUrl, ratio })} />
                  </AnimatePresence>
                  </div>}
                </div>
                <div className="media-details">
                <MediaToolbar actions={<>{screenshotUrl && !activeVideo && !conversation && <ImageDownload key={screenshotUrl} url={screenshotUrl} title={`${selected.name} · ${label ?? selected.name}`} locale={locale} />}{enlarge}</>} settings={!selected.previewImages?.length && <div data-media-size role="group" aria-label={copy.work.previewSize} className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg border border-[var(--surface-border)] p-1">
                  {([{ mobile: false, label: copy.work.desktop, Icon: Monitor }, { mobile: true, label: copy.work.mobile, Icon: Smartphone }]).map(mode => (
                    <button key={mode.label} type="button" aria-pressed={mobile === mode.mobile} onClick={() => setMobile(mode.mobile)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[hsl(var(--accent))] ${mobile === mode.mobile ? "bg-[hsl(var(--accent))] text-white" : "text-black/65 hover:bg-black/5 dark:text-white/65 dark:hover:bg-white/5"}`}>
                      <mode.Icon size={16} aria-hidden="true" />{mode.label}
                    </button>
                  ))}
                </div>}
                  navigation={previewPages && (previewPages.length > 1 || selected.previewImages?.length) && <div role="group" aria-label={copy.work.previewPage} className="flex min-w-0 items-center">
                  {previewPages.length > 1 ? <PreviewArrows previous={copy.work.previousPreview} next={copy.work.nextPreview} onPrevious={() => changePreview(-1)} onNext={() => changePreview(1)}>
                    {caption}
                  </PreviewArrows> : caption}
                </div>} />
                {hasConversations && <div className="mt-3 flex flex-wrap justify-center gap-1" role="group" aria-label={copy.work.previewPage}>
                  {previewPages?.map((page, index) => <button key={page.screenshots.desktop} type="button"
                    aria-pressed={pageIndex === index} onClick={() => setPageIndex(index)}
                    className="rounded-md px-1 py-2 text-xs hover:bg-[var(--surface-hover)] aria-pressed:bg-[var(--surface-selected)] sm:px-2">
                    {galleryLabel(page.label)}
                  </button>)}
                </div>}
                </div>
              </div>}
            {activeKind !== "photos" && <DocumentPreview key={`${selected.id}-${activeKind}`} url={(activeKind === "slides" ? selected.slidesUrl : selected.paperUrl)!} title={selected.name} locale={locale} presentation={activeKind === "slides"} previewUrl={activeKind === "slides" ? selected.slidesPreviewUrl : undefined} enlarge={enlarge} />}

            </>}</MediaPreview>
            </section>}
            {experiencePhoto}
            <p className="mt-3 max-w-2xl whitespace-pre-line text-sm leading-6 text-black/70 dark:text-white/70">{selected.description}</p>
          </div>
          {relatedExperience && <section className="min-w-0 text-sm" aria-label={locale === "it" ? "Esperienza collegata" : "Related experience"}>
            <h3 className="mb-1 font-semibold">{locale === "it" ? "Esperienza collegata" : "Related experience"}</h3>
            <JourneyRelationLink href={relatedExperience.href} kind="experience" title={relatedExperience.title}
              context={relatedExperience.company} color={relatedExperience.color} />
          </section>}
          {groups.length > 0 ? <aside aria-label={copy.projectCard.technologiesByCategory(selected.name)} className="relative w-full max-w-full self-start min-h-0 min-w-0">
            <div className="flex flex-col">
            <h3 className="text-left text-xs font-semibold uppercase tracking-wider text-[var(--page-muted)]">Stack</h3>
            <div ref={stackScroll} data-work-stack-scroll tabIndex={stackScrollable ? 0 : undefined} className="mt-3 overflow-visible overscroll-contain sm:max-h-[158px] sm:overflow-auto sm:pr-1" onScroll={updateStackOverflow}>
            <ul className="grid grid-cols-[repeat(auto-fill,28px)] items-start gap-2 sm:min-w-max sm:grid-flow-col sm:auto-cols-[28px] sm:grid-cols-none">
              {groups.map(group => <li key={group.category} aria-label={displayStackCategory(group.category, locale)}>
                <details className="mb-3 border-b border-black/10 pb-2 dark:border-white/10" onToggle={event => {
                  if (event.currentTarget.open) showStackLabel(event.currentTarget, displayStackCategory(group.category, locale), "");
                  else updateStackLabel();
                }} onMouseLeave={event => { if (!event.currentTarget.open) updateStackLabel(); }}>
                  <summary data-stack-name={displayStackCategory(group.category, locale)} aria-label={displayStackCategory(group.category, locale)} onMouseEnter={event => showStackLabel(event.currentTarget, displayStackCategory(group.category, locale), "")}
                    onFocus={event => showStackLabel(event.currentTarget, displayStackCategory(group.category, locale), "")}
                    onBlur={() => setStackLabel(null)} className="grid size-7 cursor-pointer list-none place-items-center rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-[hsl(var(--accent))] [&::-webkit-details-marker]:hidden">
                    <StackCategoryIcon category={group.category} className="size-5 opacity-80" />
                  </summary>
                </details>
                <ul className="flex flex-col gap-2">
              {group.entries.map(entry => <li key={entry.name}>
                <details className="group relative" onToggle={event => {
                  if (event.currentTarget.open) showStackLabel(event.currentTarget, entry.name, displayStackCategory(group.category, locale));
                  else updateStackLabel();
                }} onMouseLeave={event => { if (!event.currentTarget.open) updateStackLabel(); }}>
                  <summary data-stack-name={entry.name} data-stack-category={displayStackCategory(group.category, locale)} aria-label={`${entry.name} · ${displayStackCategory(group.category, locale)}`} onMouseEnter={event => showStackLabel(event.currentTarget, entry.name, displayStackCategory(group.category, locale))}
                    onFocus={event => showStackLabel(event.currentTarget, entry.name, displayStackCategory(group.category, locale))}
                    onBlur={() => setStackLabel(null)} className="flex cursor-pointer list-none rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-[hsl(var(--accent))] [&::-webkit-details-marker]:hidden">
                    <StackBadge item={entry} label={false} compact />
                  </summary>
                </details>
              </li>)}
                </ul>
              </li>)}
            </ul>
            </div>
            {moreStackColumns && <div aria-hidden className="pointer-events-none absolute bottom-0 right-0 top-7 flex w-5 items-center justify-end bg-gradient-to-l from-[var(--surface-bg)] to-transparent"><ChevronRight size={14} /></div>}
            {moreStack && <div aria-hidden className="pointer-events-none absolute bottom-0 left-3 right-0 flex h-6 items-end justify-center bg-gradient-to-t from-[var(--surface-bg)] to-transparent"><ChevronDown size={14} /></div>}
            </div>
          </aside> : stackCatalog.message && <p role="status" className="text-xs leading-5 text-black/55 dark:text-white/55">{copy.publication.stack[stackCatalog.message]}</p>}
        </div>
        {hasResources && <section className="mt-6 text-sm" aria-label={locale === "it" ? "Risorse" : "Resources"}>
          <h3 className="font-semibold">{locale === "it" ? "Risorse" : "Resources"}</h3>
          <ul className="mt-2 divide-y divide-[var(--surface-border)]">
            {(selected.publication || selected.publicationUrl) && <li className="py-2">
              {selected.publicationUrl ? <a className={linkClass} href={selected.publicationUrl} target="_blank" rel="noreferrer"><Trophy size={16} aria-hidden />{selected.publication || (locale === "it" ? "Pubblicazione" : "Publication")}</a> : <span className={linkClass}><Trophy size={16} aria-hidden />{selected.publication}</span>}
            </li>}
            {selected.paperUrl && !paperAlreadyListed && <li><a className={linkClass} href={selected.paperUrl} target="_blank" rel="noreferrer"><BookOpen size={16} aria-hidden />{materialsScope === "physiq" ? (locale === "it" ? "Tesi magistrale" : "Master’s thesis") : (paperProvider ? `Paper · ${paperProvider}` : (locale === "it" ? "Leggi il paper" : "Read the paper"))} <span className="font-mono text-xs">PDF</span></a></li>}
            {selected.slidesUrl && (!materialsScope || (academicDocumentUrls && !slidesAlreadyListed)) && <li><a className={linkClass} href={selected.slidesUrl} target="_blank" rel="noreferrer"><Presentation size={16} aria-hidden />{copy.work.slides}</a></li>}
            {selected.articleUrl && <li><a className={linkClass} href={selected.articleUrl} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden />{locale === "it" ? "Articolo sulla ricerca" : "Article about the research"} · {articleProvider}</a></li>}
            {visitUrl && <li><a className={linkClass} href={visitUrl} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden />{copy.work.visit}</a></li>}
            {selected.sourceUrl && <li><a className={linkClass} href={selected.sourceUrl} target="_blank" rel="noreferrer"><BrandIcon brand="github" />{copy.work.source}</a></li>}
          </ul>
          <AcademicMaterials scope={materialsScope} locale={locale} heading={false} />
        </section>}
        {experienceDocuments}
        {selected.url && !selected.preview && <p className="mt-6 text-sm text-black/60 dark:text-white/60">{copy.websites.linkOnly}</p>}
        </div>
      </section>
      {stackLabel && createPortal(<span data-work-stack-label aria-hidden className="pointer-events-none fixed z-50 max-w-40 rounded-md border border-black/10 bg-white px-2 py-1 text-xs shadow-md dark:border-white/15 dark:bg-zinc-900" style={{ right: stackLabel.right, top: stackLabel.top }}>
        <span className="block font-medium">{stackLabel.name}</span>
        {stackLabel.category && <span className="block text-black/55 dark:text-white/55">{stackLabel.category}</span>}
      </span>, document.body)}
    </div>
  );
}
