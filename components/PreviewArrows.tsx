import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

export function PreviewArrows({ previous, next, onPrevious, onNext, previousDisabled = false, nextDisabled = false, children }: {
  previous: string; next: string; onPrevious: () => void; onNext: () => void;
  previousDisabled?: boolean; nextDisabled?: boolean; children?: ReactNode;
}) {
  return <>
    <button type="button" data-preview-arrow aria-label={previous} title={previous} disabled={previousDisabled} onClick={onPrevious} className="media-preview-control"><ChevronLeft size={18} aria-hidden /></button>
    {children}
    <button type="button" data-preview-arrow aria-label={next} title={next} disabled={nextDisabled} onClick={onNext} className="media-preview-control"><ChevronRight size={18} aria-hidden /></button>
  </>;
}
