"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MediaToolbar } from "./MediaToolbar";
import { MediaLoading } from "./MediaLoading";
import { PreviewArrows } from "./PreviewArrows";
import { presentationPreviewUrl, presentationProgress } from "@/lib/powerPointPreview";
import type { Locale } from "@/lib/i18n/config";

export function PowerPointPreview({ url, title, locale, previewUrl, enlarge, download }: { url: string; title: string; locale: Locale; previewUrl?: string; enlarge?: ReactNode; download?: ReactNode }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const readiness = useRef<MutationObserver | null>(null);
  const advance = (key: "ArrowLeft" | "ArrowRight") => {
    frame.current?.contentWindow?.document.dispatchEvent(new KeyboardEvent("keydown", { key, keyCode: key === "ArrowLeft" ? 37 : 39, shiftKey: key === "ArrowLeft", bubbles: true }));
  };
  const viewer = previewUrl ? presentationPreviewUrl(previewUrl) : null;
  const [loaded, setLoaded] = useState(false);
  const [progress, setProgress] = useState<ReturnType<typeof presentationProgress>>(null);
  useEffect(() => {
    setLoaded(false);
    setProgress(null);
    const update = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow || event.data?.type !== "mstefan:presentation-progress") return;
      const next = presentationProgress(event.data);
      if (next) setProgress(next);
    };
    window.addEventListener("message", update);
    return () => {
      window.removeEventListener("message", update);
      readiness.current?.disconnect();
    };
  }, [viewer]);
  const italian = locale === "it";
  return <section data-media-viewer data-powerpoint-preview aria-label={`${title}: PowerPoint`}>
    {viewer ? <><div className="media-stage-window"><div data-preview-stage className="media-frame" style={{ height: loaded ? undefined : "var(--stage-height, auto)" }}><iframe ref={frame} src={viewer} aria-busy={!loaded} data-media-content data-loading={!loaded} onLoad={event => {
      const element = event.currentTarget;
      element.contentDocument?.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const dialog = element.closest<HTMLDialogElement>("dialog");
        if (dialog?.matches(":modal")) dialog.close();
      }, true);
      element.contentWindow?.postMessage({ type: "mstefan:presentation-progress-request" }, window.location.origin);
      readiness.current?.disconnect();
      const stage = element.contentDocument?.querySelector("#stage");
      const waiting = element.contentDocument?.querySelector<HTMLElement>("#waitingIndicator");
      if (!stage || !waiting) {
        setLoaded(true);
        return;
      }
      const reveal = () => {
        const bounds = waiting.getBoundingClientRect();
        const hidden = !bounds.width || !bounds.height || element.contentWindow?.getComputedStyle(waiting).visibility === "hidden";
        if (!hidden || !stage.querySelector("canvas")) return;
        readiness.current?.disconnect();
        setLoaded(true);
      };
      const observer = new MutationObserver(reveal);
      readiness.current = observer;
      observer.observe(stage, { childList: true, subtree: true });
      observer.observe(waiting, { attributes: true });
      reveal();
    }} title={`${title}: PowerPoint`} allow="autoplay; fullscreen" allowFullScreen loading="lazy" className="block aspect-video w-full border-0" />
      {!loaded && <MediaLoading label={italian ? "Caricamento presentazione…" : "Loading presentation…"} />}
      </div></div>
      <div className="media-details"><MediaToolbar actions={<>{download}{enlarge}</>} navigation={<PreviewArrows previous={italian ? "Passaggio precedente" : "Previous step"} next={italian ? "Passaggio successivo" : "Next step"} previousDisabled={!loaded} nextDisabled={!loaded} onPrevious={() => advance("ArrowLeft")} onNext={() => advance("ArrowRight")}>
        <span className="media-caption media-count" aria-live="polite">{progress ? `${progress.current} / ${progress.total}` : "…"}</span>
      </PreviewArrows>} /></div></>
      : <><p role="status" className="p-4 text-sm">{italian ? "Anteprima non disponibile. Scarica il PowerPoint per aprirlo." : "Preview unavailable. Download the PowerPoint to open it."}</p><div data-media-fallback className="flex justify-center">{download}</div></>}
  </section>;
}
