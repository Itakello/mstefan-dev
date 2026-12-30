import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, dirname, join, resolve } from "node:path";

function findFiles(root, extension) {
  const matches = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) matches.push(...findFiles(path, extension));
    else if (entry.isFile() && entry.name.endsWith(extension)) matches.push(path);
  }
  return matches;
}

const resultsDirectory = resolve(process.argv[2] ?? ".artifacts/playwright/test-results");
const evidenceDirectory = resolve(process.argv[3] ?? ".artifacts/playwright/evidence");
mkdirSync(evidenceDirectory, { recursive: true });

const metadata = {
  schemaVersion: 1,
  source: process.env.VISUAL_REVIEW_SOURCE ?? "unspecified",
  repository: process.env.GITHUB_REPOSITORY ?? null,
  pullRequest: process.env.VISUAL_REVIEW_PR_NUMBER ?? null,
  baseSha: process.env.VISUAL_REVIEW_BASE_SHA ?? null,
  headSha: process.env.VISUAL_REVIEW_HEAD_SHA ?? null,
  previewUrl: process.env.PLAYWRIGHT_BASE_URL ?? null,
  plan: "specs/mstefan-site-review.md",
  workflowRun: process.env.GITHUB_RUN_ID
    ? `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : null,
};
writeFileSync(join(evidenceDirectory, "metadata.json"), `${JSON.stringify(metadata, null, 2)}\n`);

const workshopIndex = resolve(".artifacts/workshop/index.json");
metadata.workshopIndex = existsSync(workshopIndex) ? ".artifacts/workshop/index.json" : null;
metadata.workshopStoryIds = existsSync(workshopIndex)
  ? Object.values(JSON.parse(readFileSync(workshopIndex, "utf8")).entries).filter(entry => entry.type === "story").map(entry => entry.id).sort()
  : [];
const workshopEvidenceDirectory = resolve(dirname(resultsDirectory), "workshop");
metadata.composites = [];

function packPngs(images, output, originals, axis) {
  const horizontal = axis === "hstack";
  const extent = Math.max(...images.map(file => readFileSync(file).readUInt32BE(horizontal ? 20 : 16)));
  const filters = images.map((_, index) =>
    `[${index}:v]format=rgba,pad=${horizontal ? `iw:${extent}` : `${extent}:ih`}:0:0:color=black@0[p${index}]`);
  filters.push(`${images.map((_, index) => `[p${index}]`).join("")}${axis}=inputs=${images.length}`);
  execFileSync("ffmpeg", ["-loglevel", "error", "-n", ...images.flatMap(file => ["-i", file]),
    "-filter_complex", filters.join(";"), "-frames:v", "1", "-threads", "1", output]);
  mkdirSync(originals, { recursive: true });
  const panels = images.map(file => {
    const original = join(originals, basename(file));
    renameSync(file, original);
    return original.slice(evidenceDirectory.length + 1);
  });
  metadata.composites.push({ name: basename(output), axis, panels });
}

// Keep each supplemental theme pair at native resolution and the originals in the artifact.
for (const root of [resultsDirectory, workshopEvidenceDirectory]) {
  if (!existsSync(root)) continue;
  const images = findFiles(root, ".png");
  const originals = join(evidenceDirectory, "originals", basename(root));
  for (const light of images) {
    const name = basename(light);
    if (!/^(work-integrated|work-media|dense-stack|stack-journey|journey-search|journey-filter|journey-junction|journey-degree|portfolio-selected-and-incomplete-draft|experience-child-relation|experience-parent-relation-focus|portrait-(?:profile|role)|image-download-failed|career-completed|contact|rec-comparison)-.*-light\.png$/.test(name)) continue;
    const dark = images.find(file => basename(file) === name.replace(/-light\.png$/, "-dark.png"));
    if (!dark) continue;
    const output = light.replace(/-light\.png$/, "-light-dark.png");
    packPngs([light, dark], output, originals, name.startsWith("portfolio-") ? "vstack" : "hstack");
  }
}

const pageImages = findFiles(resultsDirectory, ".png");
// Include the contact stories in both review batches while preserving the standalone Workshop matrix.
if (existsSync(workshopEvidenceDirectory)) {
  const controls = findFiles(workshopEvidenceDirectory, ".png").filter(file =>
    /^workshop-(?:brandicon--brand-marks|iconlink--contact-links)-(?:desktop|mobile)-(?:light|dark)\.png$/.test(basename(file)));
  for (const file of controls) {
    const panel = join(resultsDirectory, basename(file));
    copyFileSync(file, panel);
    pageImages.push(panel);
  }
}
const originals = join(evidenceDirectory, "originals", basename(resultsDirectory));
for (const locale of ["en", "it"]) {
  for (const mode of ["light", "dark", "forced", "reduced"]) {
    const columns = [];
    for (const group of ["transition", "wrapped"]) {
      for (const width of [1280, 390]) {
        const prefix = `language-${group}-${width}-${mode}-to-${locale}`;
        const frames = pageImages.filter(file => basename(file).startsWith(`${prefix}-`)).sort();
        if (!frames.length) continue;
        if (mode === "light" || mode === "dark") {
          // Keep the text readable when the reviewer fits each panel to its viewport.
          const panelSize = width === 1280 ? 3 : 4;
          for (let start = 0; start < frames.length; start += panelSize) {
            const panel = frames.slice(start, start + panelSize);
            if (panel.length < 2) continue;
            const output = join(dirname(panel[0]), `${prefix}-frames-${start + 1}.png`);
            packPngs(panel, output, originals, width === 1280 ? "vstack" : "hstack");
          }
          continue;
        }
        const column = join(dirname(frames[0]), `${prefix}.png`);
        packPngs(frames, column, originals, "vstack");
        columns.push(column);
      }
    }
    if (columns.length >= 2) {
      packPngs(columns, join(dirname(columns[0]), `language-transition-desktop-mobile-${mode}-to-${locale}-keyboard-focus-next-tab.png`), originals, "hstack");
    }
  }
}
const supplementalGroups = [
  ...[1024, 390].flatMap(width => [
    ...["dark", "light"].map(theme => [
      `theme-reveal-${width}-to-${theme}-before-mid-settled`,
      new RegExp(`^theme-reveal-${width}-to-${theme}-(?:before|mid|settled)[.]png$`),
      width === 390 ? "hstack" : "vstack",
    ]),
    [`theme-reveal-${width}-forced-colors-and-reduced-motion`, new RegExp(`^theme-reveal-${width}-(?:forced-colors|reduced-motion)[.]png$`)],
  ]),
  ["contact-footer-640-locales-themes-and-workshop-brand-marks-contact-links", /^(?:contact-footer-640-(?:it|en)-light-dark|workshop-.+)\.png$/],
  ...["desktop", "mobile"].map(size => [
    `contact-keyboard-${size}-arrival-next-tab-normal-forced-colors`, new RegExp(`^contact-keyboard-${size}-(?:active|none)-(?:arrival|next-tab)\\.png$`),
  ]),
  ...[390, 1280].map(width => [
    `activity-expanded-${width}-locales`, new RegExp(`^activity-expanded-(?:en|it)-${width}-light-dark\\.png$`),
  ]),
  ["share-experience-segato-trento-master-locales", /^share-experience-(?:segato|trento-master)-(?:en|it)\.png$/],
  ["share-project-llm-interaction-simulator-locales", /^share-project-llm-interaction-simulator-(?:en|it)\.png$/],
  ["journey-mobile-escape-focus-and-menu-themes", /^journey-mobile-(?:escape-focus|menu-compact|menu-reduced-motion)-(?:dark|light|forced-colors-light)\.png$/, "hstack"],
  ...["en", "it"].map(locale => [`header-logo-focus-${locale}-themes`, new RegExp(`^header-logo-${locale}-.*[.]png$`)]),
  ["header-desktop-scrolled-home-focus-themes", /^header-desktop-scrolled-home-focus-(?:light|dark|forced-colors-light)\.png$/],
  ["header-desktop-scrolled-theme-and-reduced-motion-themes", /^header-desktop-scrolled-(?:theme-focus|reduced-motion)-(?:light|dark)\.png$/],
  ["first-gallery-mobile-tap-before-and-after-keyboard-replay", /^work-media-first-(?:tap-before-hydration|tap-after-replay|keyboard-after-replay)-light-dark\.png$/],
  ["first-journey-selection-before-and-after-replay", /^stack-journey-selection-(?:before-hydration|after-replay)-light-dark\.png$/],
  ["career-completed-selection-states", /^career-completed-(?:selection-)?desktop-light-dark\.png$/],
  ["stack-journey-mobile-dense-and-focus-states", /^stack-journey-(?:dense|(?:category-focus|forced-colors-focus|technology-focus)-it(?:-scrolled-resized)?)-320-light-dark\.png$/],
  ...["desktop", "mobile"].flatMap(size => [
    [`experience-relations-${size}`, new RegExp(`^experience-(?:child-relation|parent-relation-focus)-${size}-light-dark\\.png$`)],
    [`journey-chronology-${size}`, new RegExp(`^journey-(?:degree-projects|junction-(?:experience|focus|dot-(?:co-voyager|rec|exit)))-${size}-(?:light-dark|forced-colors)\\.png$`)],
    [`journey-filter-open-group-mixed-${size}-light-dark-forced-colors`, new RegExp(`^journey-filter-(?:open-(?:en|it)-${size}-(?:light|dark|forced-colors)|(?:group|mixed)-${size}-(?:light-dark|forced-colors))\\.png$`)],
    [`journey-filter-education-combined-research-${size}-light-dark`, new RegExp(`^journey-filter-(?:education|combined-research)-${size}-light-dark\\.png$`)],
    [`journey-search-focus-${size}-light-dark`, new RegExp(`^journey-search-(?:open-focus|filter-focus|restored-focus|undated-experience-focus|project-focus)-${size}-light-dark\\.png$`)],
    [`journey-search-results-${size}-light-dark`, new RegExp(`^journey-search-(?:older-branch|empty|selected-collapsed|undated-experience-selected|project-selected)-${size}-light-dark\\.png$`)],
    [`journey-search-${size}-forced-colors`, new RegExp(`^journey-search-.*-${size}-forced-colors\\.png$`)],
  ]),
  ["first-enlarge-mobile-tap-open-restored-light-dark", /^first-enlarge-mobile-tap-(?:light|dark)-(?:open|restored)\.png$/],
  ["first-enlarge-desktop-keyboard-open-restored-light-dark", /^first-enlarge-desktop-keyboard-(?:light|dark)-(?:open|restored)\.png$/],
  ["first-enlarge-desktop-keyboard-open-restored-forced", /^first-enlarge-desktop-keyboard-forced-(?:open|restored)\.png$/],
  ["conversation-viewports", /^conversation-(?:desktop|mobile)\.png$/],
  ["home-featured-media-viewports", /^home-featured-media-(?:desktop|mobile)\.png$/],
  ...["activity-unavailable", "activity-home-unavailable"].flatMap(state => [390, 1280].map(width => [
    `${state}-${width}-locales`, new RegExp(`^${state}-(?:en|it)-${width}-light-dark\\.png$`),
  ])),
  ...[320, 1280].map(width => [`academic-timeline-${width}-locales`, new RegExp(`^academic-timeline-(?:en|it)-${width}\\.png$`)]),
  ...[390, 1280].map(width => [`portfolio-selected-and-incomplete-draft-${width}-locales`, new RegExp(`^portfolio-selected-and-incomplete-draft-(?:en|it)-${width}-light-dark\\.png$`)]),
  ...["bachelor", "master"].flatMap(degree => ["desktop", "mobile"].map(size => [
    `${degree}-${size}-locales`, new RegExp(`^${degree}-(?:en|it)-${size}-light-dark\\.png$`),
  ])),
];
for (const [name, pattern, axis = "vstack"] of supplementalGroups) {
  const images = pageImages.filter(file => pattern.test(basename(file))).sort();
  if (images.length < 2) continue;
  packPngs(images, join(dirname(images[0]), `${name}.png`), originals, axis);
}
metadata.captures = [...findFiles(resultsDirectory, ".png"), ...(existsSync(workshopEvidenceDirectory) ? findFiles(workshopEvidenceDirectory, ".png") : [])].map(path => basename(path)).filter(name => !/-(actual|expected|diff)\.png$/.test(name) && !name.startsWith("test-failed-")).sort();
const nativeFaviconProof = join(resultsDirectory, "native-favicon", "proof.json");
if (existsSync(nativeFaviconProof)) metadata.nativeFavicon = JSON.parse(readFileSync(nativeFaviconProof, "utf8"));

writeFileSync(join(evidenceDirectory, "metadata.json"), `${JSON.stringify(metadata, null, 2)}\n`);
