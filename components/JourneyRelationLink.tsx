import type { CSSProperties } from "react";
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
    className={`group flex min-h-9 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-sm no-underline hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[hsl(var(--accent))] ${ICON_LINK_COLOR_CLASS}`}>
    <Icon size={16} strokeWidth={2.35} aria-hidden="true" className="shrink-0" style={{ "--branch-color": color } as CSSProperties} />
    <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere] group-hover:underline group-focus-visible:underline">{title}</span>
    {context && <span className="max-w-[48%] shrink-0 text-right text-xs [overflow-wrap:anywhere]">{context}</span>}
  </Link>;
}
