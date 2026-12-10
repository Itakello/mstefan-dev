import { AboutContent, AboutLivePreview, AboutCareerLivePreview } from "@/components/cms/AboutContent";
import { notFound } from "next/navigation";

import { getLocalizedMetadata } from "@/lib/i18n/metadata";
import { isSupportedLocale } from "@/lib/i18n/routing";
import styles from "@/components/cms/AboutContent.module.css";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) notFound();
  return getLocalizedMetadata(locale, "about");
}

export default async function AboutPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ preview?: string; previewSource?: string }> }) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) notFound();
  const { getPageContent } = await import("@/lib/cms/pageContent");
  const query = await searchParams;
  const preview = query.preview === "1";
  const careerPreview = preview && query.previewSource === "career";
  const { getCareerContent } = await import("@/lib/cms/career");
  const [content, career] = await Promise.all([getPageContent("about", locale, preview && !careerPreview), getCareerContent(locale, careerPreview)]);

  const Content = careerPreview ? AboutCareerLivePreview : preview ? AboutLivePreview : AboutContent;
  return <Content className={styles.page} content={content} career={career} locale={locale} now={Date.now()} />;
}
