"use client";

import { Maximize2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Locale } from "@/lib/i18n/config";

export function MediaPreview({ title, locale, children, controls, mediaKind }: { title: string; locale: Locale; children: (enlarge: ReactNode) => ReactNode; controls?: ReactNode; mediaKind?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const enlarge = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const italian = locale === "it";
  const layout = useRef<HTMLDivElement>(null);
  const switchable = Boolean(controls) && !expanded;
  useLayoutEffect(() => {
    const grid = layout.current!;
    const stage = grid.querySelector<HTMLElement>("[data-preview-stage]");
    if (!switchable || !stage) {
      grid.style.removeProperty("--stage-height");
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      grid.style.setProperty("--stage-height", `${entry.borderBoxSize[0].blockSize}px`);
    });
    observer.observe(stage, { box: "border-box" });
    return () => observer.disconnect();
  }, [switchable, mediaKind]);
  useEffect(() => {
    const element = dialog.current;
    if (!element || !expanded) return;
    element.close();
    element.showModal();
    close.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, [expanded]);
  return <dialog ref={dialog} open data-media-preview data-media-expanded={expanded || undefined}
    aria-label={`${title}: ${italian ? "Anteprima" : "Media preview"}`} className="media-preview"
    onClose={() => {
      if (dialog.current?.open) return;
      setExpanded(false);
      dialog.current?.show();
      requestAnimationFrame(() => enlarge.current?.focus());
    }}>
    <div className={expanded ? "mb-2 flex justify-end p-1" : "hidden"}>
      <button ref={close} type="button" onClick={() => dialog.current?.close()} aria-label={italian ? "Chiudi anteprima" : "Close preview"} className="media-preview-control"><X size={18} aria-hidden /></button>
    </div>
    <div ref={layout} className="media-preview-layout">
    {controls && !expanded && <div data-media-controls>{controls}</div>}
    {children(<button ref={enlarge} type="button" data-media-enlarge onClick={() => setExpanded(true)} aria-label={italian ? "Ingrandisci anteprima" : "Enlarge preview"} title={italian ? "Ingrandisci anteprima" : "Enlarge preview"} hidden={expanded} className="media-preview-control"><Maximize2 size={18} aria-hidden /></button>)}
    </div>
  </dialog>;
}
