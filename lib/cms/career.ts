import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getPayload } from "payload";
import config from "@payload-config";
import type { Locale } from "@/lib/i18n/config";
import { withCareerMedia, type CareerContent } from "./career-media";

export function careerNow() {
  const fixed = process.env.VISUAL_CAREER_TIME;
  return fixed ? Date.parse(fixed) : Date.now();
}

export const getCareerContent = cache(async (locale: Locale, preview: boolean): Promise<CareerContent> => {
  const payload = await getPayload({ config });
  const user = preview ? (await payload.auth({ headers: await headers() })).user : null;
  if (preview && !user) notFound();
  const career = await payload.findGlobal({
    slug: "career", locale, fallbackLocale: false, draft: preview, depth: 1,
    overrideAccess: !preview, user,
  });
  if (preview) return withCareerMedia(career);
  if (career._status !== "published") return { ...career, assets: null, jobs: [] };
  const content = withCareerMedia(career);
  return { ...content, assets: null, jobs: content.jobs?.map((job) => job.summary?.trim() || job.documents?.some((document) => document.file) ? job : { ...job, photo: null }) };
});
