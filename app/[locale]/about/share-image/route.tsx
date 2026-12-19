import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { journeyProjects } from "@/lib/journeyProjects";
import { isSupportedLocale } from "@/lib/i18n/routing";
import { getCopy } from "@/lib/i18n/copy";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) return new Response(null, { status: 404 });
  const slug = request.nextUrl.searchParams.get("project");
  const project = (await journeyProjects(locale)).items.find(item => item.slug === slug);
  if (!project) return new Response(null, { status: 404 });
  return new ImageResponse(
    <div style={{ display: "flex", width: "100%", height: "100%", background: "#090909", color: "#fafafa", padding: "70px 80px", gap: 60, alignItems: "center", fontFamily: "sans-serif" }}>
      <svg width="100" height="450" viewBox="0 0 100 450" style={{ flexShrink: 0 }}>
        <path d="M20 0V450" fill="none" stroke="#25b8f3" strokeWidth="3"/>
        <path d="M20 50Q75 50 75 80V350Q75 380 20 380" fill="none" stroke="#a879ed" strokeWidth="3"/>
        <circle cx="75" cy="210" r="10" fill="#a879ed"/>
        <circle cx="20" cy="50" r="6" fill="#25b8f3"/>
        <circle cx="20" cy="380" r="6" fill="#25b8f3"/>
      </svg>
      <div style={{ display: "flex", flexDirection: "column", gap: 22, maxWidth: 860 }}>
        <div style={{ fontSize: 27, color: "#b8b8b8" }}>{locale === "it" ? "mstefan.dev / percorso" : "mstefan.dev / journey"}</div>
        <div style={{ fontSize: 66, fontWeight: 700, letterSpacing: -2 }}>{project.name}</div>
        <div style={{ fontSize: 30, color: "#d4d4d4", lineHeight: 1.35 }}>{project.shortDescription || project.description.slice(0, 180)}</div>
        <div style={{ fontSize: 24, color: "#b8b8b8", marginTop: 12 }}>{[project.year, project.type ? getCopy(locale).work.types[project.type] : "", "Massimo Stefan"].filter(Boolean).join(" · ")}</div>
      </div>
    </div>, { width: 1200, height: 630 },
  );
}
