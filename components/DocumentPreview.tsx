"use client";
import { Download, Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Locale } from "@/lib/i18n/config";
import { documentMediaUrl } from "@/lib/documentMedia";
import { presentationPreviewUrl } from "@/lib/powerPointPreview";
import { MediaToolbar } from "./MediaToolbar";
import { MediaLoading } from "./MediaLoading";
import { PreviewArrows } from "./PreviewArrows";
import { PowerPointPreview } from "./PowerPointPreview";

type DocumentPreviewProps = { url: string; title: string; locale: Locale; filename?: string | null; presentation?: boolean; previewUrl?: string; enlarge?: ReactNode };

export function DocumentPreview(props: DocumentPreviewProps) {
  return props.presentation && ((props.previewUrl && presentationPreviewUrl(props.previewUrl)) || new URL(props.url, "https://www.mstefan.dev").pathname.toLowerCase().endsWith(".pptx"))
    ? <PowerPointPreview url={props.url} title={props.title} locale={props.locale} previewUrl={props.previewUrl} enlarge={props.enlarge} download={<DocumentDownload {...props} />} />
    : <PdfDocumentPreview {...props} />;
}

export function DocumentDownload({ url, locale, filename, presentation = false }: DocumentPreviewProps) {
  const italian = locale === "it";
  let source: string;
  try { source = url.startsWith("/") && !url.startsWith("//") ? url : documentMediaUrl(url); }
  catch { return null; }
  const pathname = new URL(url, "https://www.mstefan.dev").pathname.toLowerCase();
  const powerpoint = presentation && pathname.endsWith(".pptx");
  const format = presentation && !powerpoint && !pathname.endsWith(".pdf")
    ? (italian ? "documento" : "document") : (powerpoint ? "PowerPoint" : "PDF");
  const label = `${italian ? "Scarica" : "Download"} ${format}`;
  return <a href={source} download={filename || true} target="_blank" rel="noopener noreferrer" aria-label={label} title={label} data-media-download className="media-preview-control"><Download size={18} aria-hidden /></a>;
}

function PdfDocumentPreview({ url, title, locale, filename, presentation = false, enlarge }: DocumentPreviewProps) {
  const host = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const pageHost = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const rendered = useRef<{ document: PDFDocumentProxy; page: number; scale: number; ratio: number } | null>(null);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [width, setWidth] = useState(0);
  const [pageRatio, setPageRatio] = useState(1);
  const [pageHeight, setPageHeight] = useState<number | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const italian = locale === "it";
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const updateViewport = () => setViewportHeight(window.innerHeight);
    updateViewport();
    window.addEventListener("resize", updateViewport);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => { observer.disconnect(); window.removeEventListener("resize", updateViewport); };
  }, []);
  useEffect(() => {
    setDocument(null);
    setPageHeight(null);
    setPage(1);
    setZoom(1);
    setStatus("loading");
    let disposed = false;
    let task: ReturnType<typeof import("pdfjs-dist").getDocument> | undefined;
    async function load() {
      try {
        const pdf = await import("pdfjs-dist");
        if (disposed) return;
        pdf.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        const source = documentMediaUrl(url, window.location.origin);
        task = pdf.getDocument({ url: source });
        const loaded = await task.promise;
        if (!disposed) setDocument(loaded);
      } catch { if (!disposed) setStatus("error"); }
    }
    void load();
    return () => { disposed = true; void task?.destroy(); };
  }, [url]);
  useEffect(() => {
    if (!document || !width || !viewportHeight || !canvas.current) return;
    let disposed = false;
    let render: ReturnType<Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["render"]> | undefined;
    const element = canvas.current;
    let textLayer: InstanceType<typeof import("pdfjs-dist").TextLayer> | undefined;
    async function draw() {
      try {
        const pdfPage = await document!.getPage(page);
        if (disposed) return;
        const base = pdfPage.getViewport({ scale: 1 });
        setPageRatio(base.width / base.height);
        const maxHeight = Math.max(1, parseFloat(window.getComputedStyle(host.current!).maxHeight) - 24);
        const fit = Math.min(width / base.width, maxHeight / base.height);
        const viewport = pdfPage.getViewport({ scale: fit * zoom });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const previous = rendered.current;
        if (previous?.document === document && previous.page === page && previous.scale === viewport.scale && previous.ratio === ratio) return;
        rendered.current = null;
        text.current?.replaceChildren();
        setStatus("loading");
        element.width = Math.ceil(viewport.width * ratio);
        element.height = Math.ceil(viewport.height * ratio);
        element.style.width = `${viewport.width}px`;
        element.style.height = `${viewport.height}px`;
        if (pageHost.current) {
          pageHost.current.style.width = `${viewport.width}px`;
          pageHost.current.style.height = `${viewport.height}px`;
          pageHost.current.style.setProperty("--total-scale-factor", String(viewport.scale));
        }
        render = pdfPage.render({ canvas: element, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
        await render.promise;
        if (disposed) return;
        if (text.current) {
          const { TextLayer } = await import("pdfjs-dist");
          if (disposed) return;
          text.current.replaceChildren();
          textLayer = new TextLayer({ container: text.current, viewport, textContentSource: pdfPage.streamTextContent({ includeMarkedContent: true }) });
          await textLayer.render();
        }
        if (!disposed) {
          rendered.current = { document: document!, page, scale: viewport.scale, ratio };
          setPageHeight(viewport.height);
          setStatus("ready");
        }
      } catch { if (!disposed) setStatus("error"); }
    }
    void draw();
    return () => { disposed = true; render?.cancel(); textLayer?.cancel(); };
  }, [document, page, width, zoom, presentation, viewportHeight]);
  const control = "media-preview-control";
  return <section data-pdf-preview aria-label={`${title}: ${italian ? "Lettore documenti" : "Document reader"}`} data-media-viewer className="mx-auto" style={{ width: presentation ? "100%" : `min(100%, 640px, calc(min(616px, 70svh - 24px) * ${pageRatio} + 24px))`, "--document-ratio": pageRatio } as CSSProperties}>
    <div className="media-stage-window"><div data-preview-stage className="media-frame" style={{ height: pageHeight === null && status === "loading" ? "var(--stage-height, auto)" : undefined, touchAction: zoom > 1 ? "pan-x pan-y pinch-zoom" : "pan-y pinch-zoom" } as CSSProperties}
      onTouchStart={event => { swipeStart.current = zoom === 1 && event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; }}
      onTouchCancel={() => { swipeStart.current = null; }}
      onTouchEnd={event => {
        const start = swipeStart.current;
        swipeStart.current = null;
        if (!start || !event.changedTouches.length || !document || status === "loading") return;
        const dx = event.changedTouches[0].clientX - start.x;
        const dy = event.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) setPage(current => Math.max(1, Math.min(document.numPages, current + (dx < 0 ? 1 : -1))));
      }}>
    <div ref={host} role="region" aria-label={italian ? "Pagina del documento" : "Document page"} tabIndex={0} aria-busy={status === "loading"} data-document-stage style={{ height: pageHeight ?? (presentation ? "min(480px,55svh)" : "min(640px,70svh)") }} className={`relative ${presentation ? "max-h-[min(480px,55svh)]" : "max-h-[min(640px,70svh)]"} overflow-auto bg-[var(--surface-bg)]`}>
      {status === "error" && <p role="status" className="text-sm">{italian ? "Anteprima non disponibile. Usa Scarica PDF per leggere il documento." : "Preview unavailable. Use Download PDF to read the document."}</p>}
      <div ref={pageHost} data-media-content data-loading={status === "loading"} className={`relative mx-auto ${status === "error" ? "hidden" : ""}`}><canvas ref={canvas} role="img" aria-label={`${title} · ${italian ? "pagina" : "page"} ${page}`} className="bg-white shadow-sm" /><div ref={text} data-document-text /></div>
    </div>
    {status === "loading" && <MediaLoading label={italian ? "Caricamento documento…" : "Loading document…"} />}
    </div></div>
    <div className="media-details">
    <MediaToolbar settings={!presentation && <div data-media-zoom role="group" aria-label={italian ? "Zoom documento" : "Document zoom"} className="flex items-center gap-1 text-xs">
          <button type="button" className={control} disabled={status === "loading" || !document || zoom <= 1} aria-label={italian ? "Riduci" : "Zoom out"} onClick={() => setZoom(value => Math.max(1, value - 0.25))}><Minus size={16} /></button>
          <span className="media-count inline-block min-w-10 text-center" aria-live="polite">{Math.round(zoom * 100)}%</span>
          <button type="button" className={control} disabled={status === "loading" || !document || zoom >= 2} aria-label={italian ? "Ingrandisci" : "Zoom in"} onClick={() => setZoom(value => Math.min(2, value + 0.25))}><Plus size={16} /></button>
    </div>}
    actions={<><DocumentDownload url={url} title={title} locale={locale} filename={filename} presentation={presentation} />{enlarge}</>}
    navigation={<PreviewArrows previous={italian ? "Pagina precedente" : "Previous page"} next={italian ? "Pagina successiva" : "Next page"}
      previousDisabled={status === "loading" || !document || page === 1} nextDisabled={status === "loading" || !document || page === document.numPages}
      onPrevious={() => setPage(current => Math.max(1, current - 1))} onNext={() => setPage(current => Math.min(document?.numPages ?? 1, current + 1))}>
      <span className="media-caption media-count" aria-live="polite">{page} / {document?.numPages ?? "…"}</span>
    </PreviewArrows>} />
    </div>
  </section>;
}
