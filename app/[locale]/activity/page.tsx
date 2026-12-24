import { notFound } from "next/navigation";
import { ActivityContent } from "@/components/ActivityContent";
import { readActivityData } from "@/lib/activity";
import { getLocalizedMetadata } from "@/lib/i18n/metadata";
import { isSupportedLocale } from "@/lib/i18n/routing";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) notFound();
  return getLocalizedMetadata(locale, "activity");
}

export default async function Activity({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) notFound();
  const data = await readActivityData();
  if (!data) return (
    <section className="space-y-3">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{locale === "it" ? "Attività" : "Activity"}</h1>
      <p className="text-[var(--page-muted)]" role="status">{locale === "it" ? "I dati sulle attività non sono al momento disponibili." : "Activity data is currently unavailable."}</p>
    </section>
  );
  const now = process.env.VISUAL_ACTIVITY_TIME || new Date().toISOString();
  return <ActivityContent data={data} locale={locale} now={now} />;
}
