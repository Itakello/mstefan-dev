import type { Locale } from "@/lib/i18n/config";
import type { ProjectType } from "@/lib/projectPublication";

export type LocalizedProjectCopy = {
  summary: string;
  shortSummary?: string;
  publication?: string;
};

export type PortfolioProject = {
  title: string;
  slug?: string;
  experienceBranch?: string;
  type?: ProjectType;
  copy: Record<Locale, LocalizedProjectCopy>;
  url?: string;
  websiteUrl?: string;
  previewUrls?: string[];
  previewImages?: { url: string; label: string; labelIT: string }[];
  publicationUrl?: string;
  articleUrl?: string;
  articleUrlIT?: string;
  paperUrl?: string;
  slidesUrl?: string;
  slidesPreviewUrl?: string;
  tags?: string[];
  year?: string;
  timelineDate?: string;
  language?: string;
  status: "Added";
};
