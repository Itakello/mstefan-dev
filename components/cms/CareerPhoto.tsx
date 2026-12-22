"use client";

import Image from "next/image";
import { useState, type CSSProperties } from "react";
import type { Locale } from "@/lib/i18n/config";
import { ImageDownload } from "../ImageDownload";
import { MediaToolbar } from "../MediaToolbar";
import styles from "./AboutContent.module.css";

export function CareerPhoto({ src, alt, width, height, locale, download = true }: { src: string; alt: string; width: number; height: number; locale: Locale; download?: boolean }) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  return <figure className={styles.photo} style={{ "--photo-ratio": width / height } as CSSProperties} aria-busy={status === "loading"}>
    <Image src={src} alt={alt} width={width} height={height} unoptimized loading="eager"
      onLoad={() => setStatus("ready")} onError={() => setStatus("error")}
      className={`h-auto w-full ${status === "ready" ? "" : "invisible"}`} />
    {status !== "ready" && <span role="status" className={styles.photoStatus}>{status === "loading"
      ? locale === "it" ? "Caricamento foto…" : "Loading photo…"
      : locale === "it" ? "Foto non disponibile." : "Photo unavailable."}</span>}
    {download && status === "ready" && <MediaToolbar actions={<ImageDownload url={src} title={alt} locale={locale} />} />}
  </figure>;
}
