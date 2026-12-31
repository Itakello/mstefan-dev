import type { Locale } from "@/lib/i18n/config";
import { repositoryUrlKey } from "@/lib/projectPublication";

export function projectMaterialsScope(sourceUrl?: string, slug?: string) {
  if (!sourceUrl) return slug === "explainable-ai" ? "explainable-ai" : undefined;
  switch (repositoryUrlKey(sourceUrl)) {
    case "https://github.com/mobs-fbk/llm_interaction_simulator": return "llm-simulator";
    case "https://github.com/itakello/physiq": return "physiq";
    case "https://github.com/itakello/co-voyager": return "co-voyager";
  }
}

const bachelorDocuments = { folder: "trento-bachelor", paper: "bachelor-thesis", slides: "bachelor" };
const coVoyagerDocuments = { folder: "trento-master", paper: "co-voyager-report", slides: "co-voyager" };

export function projectAcademicDocumentUrls(scope?: string) {
  const documents = scope === "explainable-ai" ? bachelorDocuments : scope === "co-voyager" ? coVoyagerDocuments : undefined;
  if (!documents) return undefined;
  const base = `https://www.mstefan.dev/academic/${documents.folder}`;
  return [`${base}/${documents.paper}.pdf`, `${base}/${documents.slides}.pdf`, `${base}/${documents.slides}.pptx`];
}

type Resource = [name: string, title: string, formats: string[], folder?: string];

export function AcademicMaterials({ scope, locale, heading = true }: { scope?: string | null; locale: Locale; heading?: boolean }) {
  const it = locale === "it";
  const slides = ["pdf", "pptx"];
  const notes = [...slides, "docx"];
  const materials: Record<string, Resource[]> = {
    "education/trento-bachelor": [
      ["bachelor-thesis", "Explanation-based Interactive Debugging of Deep Neural Networks · A User Study", ["pdf"]],
      ["bachelor", it ? "Discussione della tesi" : "Thesis defense", slides],
    ],
    "education/trento-master": [
      ["co-voyager-report", "Co-Voyager · Report", ["pdf"]],
      ["co-voyager", "Co-Voyager · Cooperative agents in Minecraft", slides],
      ["georgian", it ? "Indagine linguistica sul georgiano" : "Georgian language survey", ["pdf"]],
      ["modality", "Representing Modality", notes],
      ["watch-and-help", "Watch-and-Help", slides],
      ["concept-representation", "Concept Representation and Multimodal Abstraction", slides],
      ["negation", "Representing Negation", notes],
      ["words-to-numbers", "Words to Numbers", notes],
      ["padova", "Padova · AI e modelli generativi", ["pdf"]],
      ["social-scoring", "AI and Social Scoring · Report", ["pdf"]],
      ["social-scoring", it ? "AI and Social Scoring · Presentazione" : "AI and Social Scoring · Presentation", ["pptx"]],
    ],
    "explainable-ai": [
      [bachelorDocuments.paper, it ? "Tesi triennale" : "Bachelor’s thesis", ["pdf"], bachelorDocuments.folder],
      [bachelorDocuments.slides, it ? "Discussione della tesi" : "Thesis defense", slides, bachelorDocuments.folder],
    ],
    "co-voyager": [
      [coVoyagerDocuments.paper, it ? "Report del progetto" : "Project report", ["pdf"], coVoyagerDocuments.folder],
      [coVoyagerDocuments.slides, it ? "Presentazione del progetto" : "Project presentation", slides, coVoyagerDocuments.folder],
    ],
    "llm-simulator": [
      ["llm-simulator", it ? "Presentazione del simulatore" : "Simulator presentation", slides],
      ["prison-experiment", it ? "LLM Prison Experiment · Report preliminare" : "LLM Prison Experiment · Preliminary report", ["pdf"], "trento-master"],
    ],
    physiq: [["physiq", it ? "Discussione della tesi" : "Thesis defense", slides]],
  };
  if (!scope || !Object.hasOwn(materials, scope)) return null;
  const folder = scope.replace(/^education\//, "");
  const groups = scope === "education/trento-master" ? [
    { title: it ? "Agenti e interazione" : "Agents and interaction", names: ["co-voyager-report", "co-voyager", "watch-and-help"] },
    { title: it ? "Linguaggio e rappresentazione" : "Language and representation", names: ["georgian", "modality", "concept-representation", "negation", "words-to-numbers"] },
    { title: it ? "IA e società" : "AI and society", names: ["padova", "social-scoring"] },
  ] : [{ title: "", names: materials[scope].map(([name]) => name) }];
  return (
    <section className="mt-4 w-full text-sm" data-academic={folder}>
      {heading && <h3 className="font-semibold">{it ? "Risorse" : "Resources"}</h3>}
      {groups.map(group => <div key={group.title}>
        {group.title && <h4 className="mt-4 font-medium text-[var(--page-muted)]">{group.title}</h4>}
        <ul className="mt-2 divide-y divide-[var(--surface-border)]">
          {materials[scope].filter(([name]) => group.names.includes(name)).map(([name, title, formats, resourceFolder]) => (
            <li key={`${name}-${formats.join("-")}`} className="flex flex-wrap items-center justify-between gap-x-4 py-2">
              <span>{title}</span>
              <span className="flex gap-3">
                {formats.map(format => {
                  const label = format === "docx" ? (it ? "Note · DOCX" : "Notes · DOCX") : format.toUpperCase();
                  return (
                    <a key={format} href={`/academic/${resourceFolder ?? folder}/${name}.${format}`} aria-label={`${label} · ${title}`}
                      target="_blank" rel="noopener noreferrer" className="py-2 font-mono text-xs">
                      {label}
                    </a>
                  );
                })}
              </span>
            </li>
          ))}
        </ul>
      </div>)}
    </section>
  );
}
