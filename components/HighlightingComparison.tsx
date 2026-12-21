import { useState } from "react";
import type { Locale } from "@/lib/i18n/config";

export function HighlightingComparison({ url, locale, unavailable }: { url: string; locale: Locale; unavailable: string }) {
  const [failed, setFailed] = useState(false);
  const labels = locale === "it"
    ? ["Originale", "Sfocatura", "Ellisse", "Ritaglio", "Oscuramento", "Rettangolo"]
    : ["Original", "Blur", "Ellipse", "Crop", "Blackout", "Rectangle"];

  if (failed) return <p role="status">{unavailable}</p>;
  // The original plot contains six 948 × 684 panels spaced 992 pixels apart.
  return <div className="grid grid-cols-2 gap-2 bg-white p-2 text-center text-xs text-zinc-900 sm:grid-cols-3 sm:text-sm">
    {labels.map((label, index) => <figure key={label}>
      <figcaption className="mb-1">{label}</figcaption>
      <svg viewBox={`${30 + index * 992} 312 948 684`} className="block w-full" aria-hidden="true">
        <image href={url} width="5970" height="1027" onError={() => setFailed(true)} />
      </svg>
    </figure>)}
  </div>;
}
