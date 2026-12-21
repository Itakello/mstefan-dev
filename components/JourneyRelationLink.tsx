import Link from "next/link";
import type { Route } from "next";
import { GitBranch, GitCommitHorizontal } from "lucide-react";
import { ICON_LINK_COLOR_CLASS } from "@/lib/iconStyles";

export function JourneyRelationLink({ href, title, context, kind, color }: {
  href: string;
  title: string;
  context?: string;
  kind: "experience" | "project";
  color?: string;
}) {
  const Icon = kind === "experience" ? GitBranch : GitCommitHorizontal;
  return <Link href={href as Route}
    data-journey-kind={kind}
    className={`group flex min-h-9 w-full min-w-0 items-center gap-2 rounded-md border-s-2 border-transparent py-1.5 ps-2 text-sm no-underline hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[hsl(var(--accent))] ${ICON_LINK_COLOR_CLASS}`}
    style={{ borderInlineStartColor: color ? `color-mix(in srgb, ${color} 68%, var(--page-text))` : undefined }}>
    <Icon size={16} aria-hidden="true" className="shrink-0" />
    <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere] group-hover:underline group-focus-visible:underline">{title}</span>
    {context && <span className="max-w-[48%] shrink-0 text-right text-xs [overflow-wrap:anywhere]">{context}</span>}
  </Link>;
}
