import { useState } from "react";
import type { Locale } from "@/lib/i18n/config";

export const REC_COMPARISON_URL = "https://raw.githubusercontent.com/Itakello/REC/e27712394540e48d2dd52c2ea51d29e089112f21/samples/highlighting_modalities_sample.jpg";

export function HighlightingComparison({ url, locale, unavailable }: { url: string; locale: Locale; unavailable: string }) {
  const [failed, setFailed] = useState(false);
  const labels = locale === "it"
    ? ["Originale", "Sfocatura", "Ellisse", "Ritaglio", "Oscuramento", "Rettangolo"]
    : ["Original", "Blur", "Ellipse", "Crop", "Blackout", "Rectangle"];

  const description = locale === "it"
    ? "Lo stesso autobus rosso nella scena originale, con lo sfondo sfocato, cerchiato, ritagliato, su sfondo nero e dentro un rettangolo."
    : "The same red bus in the original scene, with a blurred background, circled, cropped, on black and outlined with a rectangle.";

  if (failed) return <p role="status">{unavailable}</p>;
  // The original plot contains six 948 × 684 panels spaced 992 pixels apart.
  return <div role="img" aria-label={description} className="grid grid-cols-2 gap-2 p-2 text-center text-xs text-[var(--page-text)] sm:grid-cols-3 sm:text-sm">
    {labels.map((label, index) => <figure key={label}>
      <figcaption className="mb-1">{label}</figcaption>
      <svg viewBox={`${30 + index * 992} ${index === 3 ? 342 : 312} 948 ${index === 3 ? 624 : 684}`} className="block w-full overflow-hidden" aria-hidden="true">
        <image href={url} width="5970" height="1027" onError={() => setFailed(true)} />
      </svg>
    </figure>)}
  </div>;
}
