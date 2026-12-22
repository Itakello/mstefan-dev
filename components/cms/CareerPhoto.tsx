"use client";

import Image from "next/image";
import { useState, type CSSProperties, type ReactNode } from "react";
import type { Locale } from "@/lib/i18n/config";
import { ImageDownload } from "../ImageDownload";
import { MediaPreview } from "../MediaPreview";
import { MediaToolbar } from "../MediaToolbar";
import styles from "./AboutContent.module.css";

export function CareerPhoto({ src, alt, width, height, locale, preview = true }: { src: string; alt: string; width: number; height: number; locale: Locale; preview?: boolean }) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const picture = (enlarge?: ReactNode) => <figure data-standalone-photo={preview || undefined} className={styles.photo} style={{ "--photo-ratio": width / height } as CSSProperties} aria-busy={status === "loading"}>
    <Image src={src} alt={alt} width={width} height={height} unoptimized loading="eager"
      onLoad={() => setStatus("ready")} onError={() => setStatus("error")}
      className={`h-auto w-full ${status === "ready" ? "" : "invisible"}`} />
    {status !== "ready" && <span role="status" className={styles.photoStatus}>{status === "loading"
      ? locale === "it" ? "Caricamento foto…" : "Loading photo…"
      : locale === "it" ? "Foto non disponibile." : "Photo unavailable."}</span>}
    {preview && <div inert={status !== "ready"} className={status === "ready" ? undefined : "invisible"}>
      <MediaToolbar actions={<><ImageDownload url={src} title={alt} locale={locale} />{enlarge}</>} />
    </div>}
  </figure>;
  return preview
    ? <MediaPreview title={alt} locale={locale}>{enlarge => picture(enlarge)}</MediaPreview>
    : picture();
}
