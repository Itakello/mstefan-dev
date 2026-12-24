"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { imageDownloadUrl } from "@/lib/imageDownload";
import type { Locale } from "@/lib/i18n/config";

export function ImageDownload({ url, title, locale }: { url: string; title: string; locale: Locale }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = `${locale === "it" ? "Scarica immagine" : "Download image"} · ${title}`;
  async function download() {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch(imageDownloadUrl(url));
      if (!response.ok) throw new Error("Image download failed");
      const blob = await response.blob();
      const source = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = source;
      link.download = new URL(url, window.location.origin).pathname.split("/").pop() || "image";
      link.click();
      setTimeout(() => URL.revokeObjectURL(source), 60_000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return <>
    <button type="button" data-media-download data-download-url={url} onClick={download} disabled={busy}
      aria-label={label} title={label} aria-busy={busy} className="media-preview-control"><Download size={18} aria-hidden /></button>
    {failed && <span role="status" className="text-xs">{locale === "it" ? "Download non riuscito." : "Download failed."} <a href={url} target="_blank" rel="noopener noreferrer" className="underline">{locale === "it" ? "Apri immagine" : "Open image"}</a></span>}
  </>;
}
