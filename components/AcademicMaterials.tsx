import type { Locale } from "@/lib/i18n/config";
import { repositoryUrlKey } from "@/lib/projectPublication";

export function projectMaterialsScope(sourceUrl?: string) {
  if (!sourceUrl) return;
  switch (repositoryUrlKey(sourceUrl)) {
    case "https://github.com/mobs-fbk/llm_interaction_simulator": return "llm-simulator";
    case "https://github.com/itakello/physiq": return "physiq";
  }
}

type Resource = [name: string, title: string, formats: string[]];

export function AcademicMaterials({ scope, locale }: { scope?: string | null; locale: Locale }) {
  const it = locale === "it";
  const slides = ["pdf", "pptx"];
  const notes = [...slides, "docx"];
  const materials: Record<string, Resource[]> = {
    "education/trento-bachelor": [
      ["bachelor-thesis", it ? "Tesi · Valutazione di un algoritmo di label clearing" : "Thesis · Evaluating a label clearing AI algorithm", ["pdf"]],
      ["bachelor", it ? "Discussione della tesi" : "Thesis defense", slides],
    ],
    "education/trento-master": [
      ["co-voyager-report", "Co-Voyager · Report", ["pdf"]],
      ["co-voyager", "Co-Voyager · Cooperative agents in Minecraft", slides],
      ["prison-experiment", "LLM Prison Experiment", ["pdf"]],
      ["georgian", it ? "Indagine linguistica sul georgiano" : "Georgian language survey", ["pdf"]],
      ["modality", "Representing Modality", notes],
      ["watch-and-help", "Watch-and-Help", slides],
      ["concept-representation", "Concept Representation and Multimodal Abstraction", slides],
      ["negation", "Representing Negation", notes],
      ["words-to-numbers", "Words to Numbers", notes],
      ["padova", "Padova · AI e modelli generativi", ["pdf"]],
      ["social-scoring", "AI and Social Scoring", slides],
    ],
    "llm-simulator": [["llm-simulator", "LLM Interaction Simulator", slides]],
    physiq: [["physiq", it ? "Discussione della tesi" : "Thesis defense", slides]],
  };
  if (!scope || !Object.hasOwn(materials, scope)) return null;
  const folder = scope.replace(/^education\//, "");
  return (
    <section className="mt-4 w-full text-sm" data-academic={folder}>
      <h3 className="font-semibold">{it ? "Materiali" : "Materials"}</h3>
      <ul className="mt-2 divide-y divide-[var(--surface-border)]">
        {materials[scope].map(([name, title, formats]) => (
          <li key={name} className="flex flex-wrap items-center justify-between gap-x-4 py-2">
            <span>{title}</span>
            <span className="flex gap-3">
              {formats.map(format => (
                <a key={format} href={`/academic/${folder}/${name}.${format}`} aria-label={`${title} (${format.toUpperCase()})`}
                  target="_blank" rel="noopener noreferrer" className="py-2 font-mono text-xs">
                  {format.toUpperCase()}
                </a>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
