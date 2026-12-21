import type { CareerContent } from "./cms/career-media";

type Experience = NonNullable<CareerContent["jobs"]>[number];

export function experienceDocuments(experience?: Experience | null) {
  return (experience?.documents ?? []).flatMap(document => document.file && typeof document.file === "object" && document.file.url && /^(?:\/(?!\/)|https?:\/\/)/i.test(document.file.url)
    ? [{ ...document, file: { ...document.file, url: document.file.url } }] : []);
}
