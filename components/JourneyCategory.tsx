import { AppWindow, BriefcaseBusiness, Globe, GraduationCap, Microscope, Wrench } from "lucide-react";
import type { Locale } from "@/lib/i18n/config";
import type { ProjectType } from "@/lib/projectPublication";
import { getCopy } from "@/lib/i18n/copy";

export const projectIcons = { Website: Globe, App: AppWindow, Tool: Wrench, Research: Microscope };

export function experienceCategories(locale: Locale) {
  const it = locale === "it";
  return [
    { value: "work", icon: BriefcaseBusiness, label: it ? "Lavoro" : "Work" },
    { value: "education", icon: GraduationCap, label: it ? "Formazione" : "Education" },
    { value: "research", icon: Microscope, label: it ? "Ricerca" : "Research" },
  ];
}

type Props = { locale: Locale } & ({ project: ProjectType } | { branch: string });

export function JourneyCategory(props: Props) {
  const category = "project" in props
    ? { icon: projectIcons[props.project], label: getCopy(props.locale).work.types[props.project] }
    : experienceCategories(props.locale).find(type => props.branch.startsWith(type.value + "/"));
  if (!category) return null;
  const { icon: Icon, label } = category;
  return <span className="work-category"><Icon size={13} aria-hidden="true" />{label}</span>;
}
